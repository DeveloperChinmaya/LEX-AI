// ChunkEmbedder.js
const fs = require("fs");
const { ChromaClient } = require("chromadb");
const OpenAI = require("openai");
const dotenv = require("dotenv");
dotenv.config();

const file_path = "./bns_clean.json";
const collection_name = "Indian_Law_Acts";

console.log("OpenAI key length:", process.env.OPENAI_API_KEY?.length);

const openai_client = new OpenAI({
  apiKey: process.env.OPENAI_API_KEY,
});

// --- Custom embedding function ---
const embeddingFunction = {generate: async (text) => {
    console.log(`🟢 Generating embeddings for ${text.length} chunk(s)...`);

    const response = await openai_client.embeddings.create({
      model: "text-embedding-3-small",
      input: text,
    });

    console.log(`✅ Embeddings generated. Each embedding length: ${response.data[0].embedding.length}`);
  return response.data.map(obj => obj.embedding);
}};

const db_client = new ChromaClient();

// --- Get or create collection (with cleanup) ---
async function getCollection() {
  try {
    // Try to delete existing collection first
    await db_client.deleteCollection({ name: collection_name });
    console.log("🗑️ Deleted existing collection");
  } catch (err) {
    console.log("No existing collection to delete");
  }
  
  // Create new collection with correct embedding function
  return await db_client.createCollection({
    name: collection_name,
    embeddingFunction: embeddingFunction,
  });
}

// --- Rest of your code remains the same ---
const raw_data = fs.readFileSync(file_path, "utf8");
const chapters = JSON.parse(raw_data);

async function push_to_collection() {
  const collection = await getCollection();
  let count = 0;

  for (const chapter of chapters) {
    for (const act of chapter.acts) {
      const text = (act.text || "").trim();
      if (!text) continue;

      const metadata = {
        law: "Bharatiya Nyaya Sanhita",
        law_type: "Criminal Law",
        chapter_code: chapter.chapter_code,
        chapter_name: chapter.chapter_name,
        act_number: act.number,
      };

      try {
        await collection.add({
          ids: [`${chapter.chapter_code}-${act.number}`],
          documents: [text],
          metadatas: [metadata],
        });
        count++;
        console.log(`✅ Added: ${act.number}`);
      } catch (err) {
        console.error(`❌ Error adding ${act.number}:`, err.message);
      }
    }
  }

  console.log(`\n✅ Total ${count} acts added successfully.`);
}

// Run the main function
push_to_collection().catch(console.error);