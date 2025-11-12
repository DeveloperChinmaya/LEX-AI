import pdfplumber
import json
import re

def extract_chapters_sections_final(pdf_path):
    """
    Extracts chapters and their sections from a legal PDF.
    - Lines like 'CHAPTERXVIII' start a new chapter.
    - The next line (all caps 'OF ...') is the chapter title.
    - Lines like 'Of ...' (capital O, rest lowercase) are sections.
    """
    chapters = []
    current_chapter = None
    expecting_title = False

    print("Starting extraction...")

    with pdfplumber.open(pdf_path) as pdf:
        for page_num, page in enumerate(pdf.pages):
            text = page.extract_text()
            if not text:
                continue

            lines = text.split('\n')

            for raw_line in lines:
                # Clean and normalize line
                clean_line = re.sub(r'[\u00A0\u2000-\u200B\u202F\u205F\u3000]', ' ', raw_line)  # remove weird spaces
                clean_line = clean_line.strip()
                if not clean_line:
                    continue

                # CHAPTER detection
                if re.fullmatch(r'CHAPTER[ A-Z0-9]+', clean_line.strip().replace(' ', '')):
                    # Save previous chapter before starting a new one
                    if current_chapter:
                        chapters.append(current_chapter)

                    chapter_id = clean_line.replace(" ", "")  # remove spaces
                    current_chapter = {
                        "chapter_number": chapter_id,
                        "chapter_title": "",
                        "sections": []
                    }
                    expecting_title = True
                    print(f"\n📘 Found {chapter_id}")
                    continue

                # CHAPTER TITLE detection (line after CHAPTER)
                if expecting_title and current_chapter:
                    if clean_line.isupper() and clean_line.startswith("OF"):
                        current_chapter["chapter_title"] = clean_line
                        expecting_title = False
                        print(f"   📖 Title: {clean_line}")
                        continue
                    else:
                        # If the next line isn’t uppercase OF..., just skip it
                        expecting_title = False
                        continue

                # SECTION detection (lines starting with 'Of ')
                if current_chapter and re.match(r'^Of ', clean_line):
                    current_chapter["sections"].append(clean_line)
                    print(f"      📂 Section: {clean_line}")
                    continue

    # Append last chapter
    if current_chapter:
        chapters.append(current_chapter)

    print(f"\n✅ Extraction complete. Found {len(chapters)} chapters.")
    return chapters


def main():
    pdf_path = "./BNS.pdf"
    chapters_data = extract_chapters_sections_final(pdf_path)

    # Save JSON
    with open("bns_chapters_sections.json", "w", encoding="utf-8") as f:
        json.dump(chapters_data, f, indent=2, ensure_ascii=False)

    # Print summary
    print("\n📊 FINAL RESULTS:")
    for chapter in chapters_data:
        print(f"\n{chapter['chapter_number']} — {chapter['chapter_title']}")
        for section in chapter["sections"]:
            print(f"  - {section}")


if __name__ == "__main__":
    main()