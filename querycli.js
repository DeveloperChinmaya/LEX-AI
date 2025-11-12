#!/usr/bin/env node
/**
 * lexai-query-cli.js
 *
 * Single-file Node.js CLI (ES module) for Lex-AI query pipeline using Chroma + OpenAI.
 *
 * Requirements (install via npm):
 *   npm install dotenv openai chromadb readline-sync
 *
 * Environment variables:
 *   OPENAI_API_KEY   - your OpenAI API key
 *   LLM_MODEL        - (optional) LLM model, default "gpt-4o-mini"
 *   CHROMA_PERSIST   - (optional) directory for local chroma persistence, default "./chroma"
 *
 * Usage:
 *   node lexai-query-cli.js
 *
 * Notes:
 * - Embedding Mode E: uses OpenAIEmbeddingFunction via chromadb to auto-embed when collections are created.
 * - Ensure your Chroma collection "law_chunks" is created with the OpenAI embedding function (see notes below).
 */

const dotenv = require("dotenv");
dotenv.config();

const fs = require("fs").promises;
const path = require("path");
const readlineSync = require("readline-sync");
const { OpenAI } = require("openai");
const { ChromaClient, OpenAIEmbeddingFunction } = require("chromadb");

const OPENAI_KEY = process.env.OPENAI_API_KEY;
const LLM_MODEL = process.env.LLM_MODEL || "gpt-4o-mini";

const CHROMA_COLLECTION_NAME = "Indian_Law_Acts";

if (!OPENAI_KEY) {
  console.error("Missing OPENAI_API_KEY in env. Exiting.");
  process.exit(1);
}

const openai = new OpenAI({ apiKey: OPENAI_KEY });


const chroma = new ChromaClient();


// === Preload chapter_content.json once at startup ===
let CHAPTER_CONTENT = [];

//IIFE Immediately Invoked Functional Expression to load chapter_content.json file
(async () => {
  try {
    const raw = await fs.readFile("./chapter_content.json", "utf8");
    const parsed = JSON.parse(raw);
    if (Array.isArray(parsed)) {
      CHAPTER_CONTENT = parsed;
      console.log(`Loaded chapter_content.json (${CHAPTER_CONTENT.length} law divisions).`);
    } else {
      console.warn("chapter_content.json is not an array.");
    }
  } catch (err) {
    console.error("Failed to load chapter_content.json:", err);
  }
})();

//openai embedding function
const embFn = {
  generate: async (text) => {
    const response = await openai.embeddings.create({
      model: "text-embedding-3-small",  // or any model you used before
      input: text,
    });
    // Return an array of embedding arrays
    return response.data.map((d) => d.embedding);
  },
};

/* Helper: get or create the chroma collection with OpenAI embedding function.
   If the collection already exists and was created differently, this will return it.
*/
async function getOrCreateChromaCollection() {
  // Try to get existing collection
  try {
    const existing = await chroma.getCollection({ name: CHROMA_COLLECTION_NAME, embeddingFunction: embFn });
    // If collection exists but has no embedding function configured here, it's fine — query will still work if embeddings exist.
    return existing;
  } catch (e) {
    // create collection with OpenAI embedding function (auto-embedding at add/query if supported)
    try {
    
      const coll = await chroma.createCollection({
        name: CHROMA_COLLECTION_NAME,
        embeddingFunction: embFn
      });
      return coll;
    } catch (err) {
      console.error("Error creating/accessing Chroma collection:", err);
      throw err;
    }
  }
}

/* === Intent detection using LLM (simple, reliable) ===
   We'll give the LLM a classification prompt and ask it to return one token among:
     case_analysis
     exact_law
     other
*/
async function detectIntentLLM(userQuery) {
  const sys = `You are an intent classifier. Given a user's query, choose exactly one of these intents:
- case_analysis
- exact_law
- other

Rules:
1) Reply with a single word (one of the three intents) and nothing else.
2) case_analysis: user is asking for analysis of factual case facts or strategy.
3) exact_law: user asks for a specific law/section/act reference or exact statutory provision.
4) other: everything else.`;

  const prompt = `${sys}\n\nUser query:\n"""${userQuery}"""`;

  const resp = await openai.chat.completions.create({
    model: LLM_MODEL,
    messages: [{ role: "user", content: prompt }],
    max_tokens: 8,
    temperature: 0.0
  });

  const text = (resp.choices?.[0]?.message?.content || "").trim().toLowerCase();
  if (text.includes("case_analysis")) return "case_analysis";
  if (text.includes("exact_law")) return "exact_law";
  return "other";
}

/* === Ask LLM to suggest law divisions for case facts ===
   Returns an array of top divisions (strings).
*/
async function askDivisionChoices(caseText) {
  const divisions = [
    "Criminal Law",
    "Civil",
    "Matrimonial/Family",
    
    "Tax",
    "Constitutional",
    "Labour",
    "Intellectual Property",
    "Consumer Protection",
    "Environmental"
  ];

  const prompt = `
You are a legal classifier assistant.

Read the user's case facts and decide which one division best applies.

Candidate divisions: ${divisions.join(", ")}

Rules:
1. Respond **only** with a valid JSON array of two strings.
2. Do not include any code fences, Markdown, explanations, or extra text.
3. The output must be directly parsable by JSON.parse().
4. Example of the only acceptable output:
["Criminal law","Civil"]

User's case facts:
"""${caseText}"""
`;

  const resp = await openai.chat.completions.create({
    model: LLM_MODEL,
    messages: [{ role: "user", content: prompt }],
    max_tokens: 150,
    temperature: 0.0
  });

  const text = (resp.choices?.[0]?.message?.content || "").trim();
  try {
    const parsed = JSON.parse(text);
    if (Array.isArray(parsed) && parsed.length) return parsed;
  } catch (e) {
    // fallback: parse lines
    const lines = text.split(/\r?\n/).map(l => l.trim()).filter(Boolean);
    return lines.slice(0, 2);
  }
//   return ["Criminal", "Civil"];
}

/* === Ask LLM to extract exact law metadata as JSON ===
   Expected keys:
   - law_type (e.g., "Section", "Article")
   - act_no (short title or act number)
   - chapter
   - section
*/
async function askExactLawMetadata(query) {
  const prompt = `You are a legal assistant. For the user's question, return a JSON object with keys:
- law_type (greater divisions like "Criminal Law", etc whatever user has asked convert starting letter to caps and add a single space between ),
- act_no (either  or act number, best effort),
- chapter_code (chapter number if possible),
- chapter_name (chapter name if possible).


ONLY return parsable JSON.

User query:
\"\"\"${query}\"\"\"
`;
  const resp = await openai.chat.completions.create({
    model: LLM_MODEL,
    messages: [{ role: "user", content: prompt }],
    max_tokens: 300,
    temperature: 0.0
  });

  const text = (resp.choices?.[0]?.message?.content || "").trim();
  try {
    const parsed = JSON.parse(text);
    return parsed;
  } catch (e) {
    const jsonMatch = text.match(/\{[\s\S]*\}/);
    if (jsonMatch) {
      try { return JSON.parse(jsonMatch[0]); } catch {}
    }
    return { law_type: null, act_no: null, chapter: null, section: null };
  }
}

/* === Chroma helpers === */

/**
 * Query chroma collection with metadata filter and return top k chunks.
 * filter: plain object with metadata keys and exact-match values (Chroma expects `where`).
 *
 * returns array of { content, metadata, distance }
 */
async function chromaQuery(collection, userQuery, filter = {}, k = 3) {
  // Chroma JS SDK query shape:
  // { queryTexts: [userQuery], nResults: k, where: filter }
  const results = await collection.query({
    queryTexts: [userQuery],
    nResults: k,
    where: filter
  });

  // results.documents[0] -> array of strings
  // results.metadatas[0] -> array of metadata objects
  // results.distances[0] -> array of distances (smaller = more similar depending on chorma config)
  const docs = [];
  const docsArr = results.documents?.[0] || [];
  const metasArr = results.metadatas?.[0] || [];
  const dists = results.distances?.[0] || [];
  for (let i = 0; i < docsArr.length; i++) {
    docs.push({
      content: docsArr[i],
      metadata: metasArr[i] || {},
      distance: typeof dists[i] !== "undefined" ? dists[i] : null
    });
  }
  return docs;
}

/**
 * chooseLikelyChapter:
 * - Loads chapter_content.json from project root (path: ./chapter_content.json)
 * - Finds mapping object where mapping.law_type matches the detected division (case-insensitive)
 * - Sends userQuery + list of chapters (kept EXACT as in file) to the LLM
 * - Forces LLM to return exact JSON: {"chapter":"<EXACT_CHAPTER_FROM_ARRAY>"}
 * - Returns the chapter string (exact) or null if not found / parsing failed
 */
async function chooseLikelyChapter(userQuery, division) {

  if (!CHAPTER_CONTENT || CHAPTER_CONTENT.length === 0) {
    console.warn("CHAPTER_CONTENT not loaded or empty");
    return null;
  }

  // find mapping where law_type matches (case-insensitive)
  const mapping = CHAPTER_CONTENT.find(m => {
    if (!m || !m.law_type) return false;
    return String(m.law_type).toLowerCase() === String(division).toLowerCase();
  });

  if (!mapping) {
    console.warn(`No chapter mapping found for law_type '${division}'`);
    return null;
  }

  const chapters = Array.isArray(mapping.chapters) ? mapping.chapters : [];
  if (chapters.length === 0) {
    console.warn(`No chapters found for law_type '${division}'`);
    return null;
  }
// Build prompt that forces exact JSON output (ForceExact: yes)
  const prompt = `
You are a legal classifier assistant.

User query:
"""${userQuery}"""

Detected law_type / division: "${division}"

Below are the available chapters for this law_type (exact strings — DO NOT CHANGE CASE OR SPELLING):
${chapters.map((c, i) => `${i+1}. ${c}`).join("\n")}

Task:
Return EXACTLY one JSON object (and nothing else) with the single key "chapter" whose value is the chapter string chosen from the list above that is MOST LIKELY to contain the applicable act / provision for the user's query.

Example valid response:
{"chapter":"CHAPTER XI"}

Important constraints:
- You must return parsable JSON only.
- The "chapter" value must be exactly one of the strings from the list above (match character-for-character).
- Do not add any commentary, explanation, or extra fields.
`;

  // call LLM (deterministic)
  let respText = "";
  try {
    const resp = await openai.chat.completions.create({
      model: LLM_MODEL,
      messages: [{ role: "user", content: prompt }],
      max_tokens: 150,
      temperature: 0.0
    });
    respText = (resp.choices?.[0]?.message?.content || "").trim();
  } catch (err) {
    console.error("LLM error while choosing chapter:", err);
    return null;
  }

  // Try to parse JSON directly
  let parsed = null;
  try {
    parsed = JSON.parse(respText);
  } catch (err) {
    // attempt to extract JSON substring
    const match = respText.match(/\{[\s\S]*\}/);
    if (match) {
      try { parsed = JSON.parse(match[0]); } catch (e) { parsed = null; }
    }
  }

  if (!parsed || typeof parsed.chapter !== "string") {
    console.warn("Could not parse chapter JSON from LLM response. Response was:\n", respText);
    return null;
  }

  const chosenChapter = parsed.chapter;

  // Validate chosenChapter exists in chapters list (exact match)
  const found = chapters.find(ch => ch === chosenChapter);
  if (!found) {
    console.warn("LLM returned a chapter that does not exactly match any chapter in mapping. Returned:", chosenChapter);
    return null;
  }

  return chosenChapter;
}


/* === LLM composition helpers === */

async function produceCaseAnalysis(queryText, topChunks) {
  const sourcesText = topChunks.map((c, i) => `--- SOURCE ${i+1} (metadata: ${JSON.stringify(c.metadata)}, distance: ${c.distance}) ---\n${c.content}`).join("\n\n");
  const prompt = `You are a legal analyst. The user asked:
"${queryText}"

Use the following supporting law text / chunk(s) to analyze the case. Cite the sources by their index (SOURCE 1, SOURCE 2, ...).

${sourcesText}

Provide:
1) short summary of how the law applies,
2) likely legal issues and possible remedies / next steps,
3) quote suggested act_number, chapter_name, chapter_code from the metadata of the retrieved chunks to research further.

Be concise but thorough.`;
  const resp = await openai.chat.completions.create({
    model: LLM_MODEL,
    messages: [{ role: "user", content: prompt }],
    max_tokens: 800,
    temperature: 0.0
  });
  return resp.choices?.[0]?.message?.content || "";
}

async function explainAct(actMetadata, actTexts) {
  const prompt = `You are a legal explainer. For this act metadata and text, give:
1) short summary in plain language (2-4 sentences),
2) key points and applicability,
3) typical penalties / remedies if applicable,
4) citation metadata.

Act metadata: ${JSON.stringify(actMetadata, null, 2)}
Act text(s):
${actTexts.map((t, i) => `--- ACT TEXT ${i+1} ---\n${t}`).join("\n\n")}

Return as readable text.`;
  const resp = await openai.chat.completions.create({
    model: LLM_MODEL,
    messages: [{ role: "user", content: prompt }],
    max_tokens: 700,
    temperature: 0.0
  });
  return resp.choices?.[0]?.message?.content || "";
}

/* === CLI main loop === */

async function main() {
  console.log("LexAI Query CLI — starting.");
  console.log("Using Chroma client-server mode: server port 8000");
  const collection = await getOrCreateChromaCollection();

  while (true) {
    const userQuery = readlineSync.question("\nEnter your query (or type 'exit'):\n> ").trim();
    if (!userQuery) continue;
    if (userQuery.toLowerCase() === "exit") break;

    // 1) Intent detection
    console.log("\nDetecting intent...");
    let intent;
    try {
      intent = await detectIntentLLM(userQuery);
    } catch (err) {
      console.warn("Intent detection failed, defaulting to 'other'.", err);
      intent = "other";
    }
    console.log("Detected intent:", intent);

    if (intent === "case_analysis") {
      // Use userQuery as case facts. (If you prefer to separate, prompt user for 'paste case facts' here.)
      const caseText = userQuery;

            console.log("\nAsking LLM for likely law divisions...");
      const divisionsSuggested = await askDivisionChoices(caseText);
      console.log("LLM suggested divisions:", divisionsSuggested.join(", "));

      // use top suggestion
      const division = divisionsSuggested?.[0] || divisionsSuggested?.[1] || "Criminal";
      console.log(`\nUsing top division: ${division}`);

      // NEW: auto-choose chapter from chapter_content.json using LLM (no user input)
      console.log("\nSelecting most likely chapter automatically from chapter_content.json...");
      let chosenChapter = null;
      try {
        chosenChapter = await chooseLikelyChapter(caseText, division);
        if (chosenChapter) {
          console.log("LLM selected chapter:", chosenChapter);
        } else {
          console.log("LLM did not return a valid chapter. Proceeding without chapter filter.");
        }
      } catch (err) {
        console.warn("Error during automatic chapter selection:", err);
        chosenChapter = null;
      }

      // Build Chroma filter (use division and chosenChapter as-is)
      let where = { };

      if (division && chosenChapter) {
  where = {
    "$and": [
      { law_type: division },
      { chapter_name: chosenChapter }
    ]
  };
} else if (division) {
  where = { division: division };
} else if (chosenChapter) {
  where = { chapter: chosenChapter };
}
      

      console.log("\nQuerying Chroma for top supporting chunks...");
      const topChunks = await chromaQuery(collection, caseText, where, 3);
      if (!topChunks || topChunks.length === 0) {
        console.log("No relevant chunks found in Chroma. You may need to add documents to the collection.");
        continue;
      }

      console.log("\nTop chunks (preview):");
      topChunks.forEach((c, i) => {
        console.log(`\n[${i + 1}] distance=${c.distance} metadata=${JSON.stringify(c.metadata)}`);
        console.log(c.content.slice(0, 400) + (c.content.length > 400 ? "..." : ""));
      });

      console.log("\nSending to LLM for case analysis...");
      const analysis = await produceCaseAnalysis(caseText, topChunks);
      console.log("\n=== CASE ANALYSIS ===\n");
      console.log(analysis);

    } else if (intent === "exact_law") {
      console.log("\nAsking LLM to return exact law metadata (JSON)...");
      const metadata = await askExactLawMetadata(userQuery);
      console.log("LLM returned metadata:", metadata);

      // Build Chroma filter from metadata (only include non-null fields)
      const where = {};
      if (metadata.act_no) where.act_no = metadata.act_no;
      if (metadata.chapter) where.chapter = metadata.chapter;
      if (metadata.section) where.section = metadata.section;
      if (metadata.law_type) where.law_type = metadata.law_type;

      // If no filter fields, fallback to searching by query text
      let exactChunks = [];
      try {
        exactChunks = await chromaQuery(collection, userQuery, where, 5);
      } catch (err) {
        console.warn("Chroma exact query failed:", err);
      }

      if (!exactChunks || exactChunks.length === 0) {
        console.log("No exact law chunks found in Chroma for that metadata. Try a broader query or add more documents.");
        continue;
      }

      console.log(`Found ${exactChunks.length} matching chunks. Sending to LLM for explained brief...`);
      const actTexts = exactChunks.map(c => c.content);
      const brief = await explainAct(metadata, actTexts);
      console.log("\n=== EXPLAINED BRIEF ===\n");
      console.log(brief);

    } else {
      // Fallback: ask LLM to answer normally
      console.log("\nGeneral question — asking LLM...");
      try {
        const resp = await openai.chat.completions.create({
          model: LLM_MODEL,
          messages: [{ role: "user", content: userQuery }],
          max_tokens: 500,
          temperature: 0.0
        });
        console.log("\n=== RESPONSE ===\n");
        console.log(resp.choices?.[0]?.message?.content || "No response from LLM.");
      } catch (err) {
        console.error("LLM query failed:", err);
      }
    }
  }

  console.log("Goodbye.");
  process.exit(0);
}

/* Run main */
main().catch(err => {
  console.error("Fatal error:", err);
  process.exit(1);
});