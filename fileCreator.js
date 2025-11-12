const fs= require("fs");

const source_file_path= "./bns_clean.json";
const dest_file_path="./chapter_content.json";

const raw_data= fs.readFileSync(source_file_path, {encoding:"utf-8"});

const data= JSON.parse(raw_data);

let chapter_content=[{law_type:"Criminal Law",
    chapters:[]
}];

for (chapter of data){
    chapter_content[0].chapters.push(chapter.chapter_name);
    console.log("added a chapter");
}

fs.writeFileSync(dest_file_path,  JSON.stringify(chapter_content));


