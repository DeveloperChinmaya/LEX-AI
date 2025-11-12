import fitz  # PyMuPDF
import re
import json


def get_text_lines(pdf_path):
    """Extracts all lines from the PDF in reading order, across all pages."""
    doc = fitz.open(pdf_path)
    lines = []
    for page in doc:
        blocks = page.get_text("blocks")
        blocks.sort(key=lambda b: (b[1], b[0]))  # sort top→bottom, left→right
        for b in blocks:
            text = b[4].strip()
            if text:
                for line in text.splitlines():
                    clean_line = line.strip()
                    if clean_line:
                        lines.append(clean_line)
    return lines


def is_gazette_line(line):
    """Detects unwanted header/footer text lines."""
    line_upper = line.upper()

    # Patterns to ignore
    if re.match(r"^\d+$", line.strip()):  # page numbers like "98"
        return True
    if "GAZETTE OF INDIA" in line_upper:
        return True
    if "PART II" in line_upper or "SECTION" in line_upper:
        return True
    if re.match(r"^_+$", line.strip()):  # underscore separators
        return True
    if line.strip() == "":
        return True

    return False


def extract_chapters_acts(pdf_path):
    """Extracts chapters and their acts from the BNS PDF, skipping Gazette headers/footers."""
    lines = get_text_lines(pdf_path)

    # Filter out Gazette junk lines
    filtered_lines = [l for l in lines if not is_gazette_line(l)]

    chapter_pattern = re.compile(r"^CHAPTER\s*[A-Z]+$", re.IGNORECASE)
    chapter_name_pattern = re.compile(r"^OF [A-Z ]+$")
    act_pattern = re.compile(r"^(\d+)\.\s")  # matches "355. " etc.

    data = []
    current_chapter = None
    current_act = None
    current_act_text = []

    for i, line in enumerate(filtered_lines):
        # 1. Detect new chapter
        if chapter_pattern.match(line):
            # Finalize previous chapter
            if current_chapter:
                if current_act:
                    current_chapter["acts"].append({
                        "number": current_act,
                        "text": "\n".join(current_act_text).strip()
                    })
                    current_act = None
                    current_act_text = []
                data.append(current_chapter)

            # Get chapter name (next line if matches pattern)
            chapter_name = ""
            if i + 1 < len(filtered_lines) and chapter_name_pattern.match(filtered_lines[i + 1]):
                chapter_name = filtered_lines[i + 1].strip()

            current_chapter = {
                "chapter_code": line.strip(),
                "chapter_name": chapter_name,
                "acts": []
            }
            continue

        # 2. Detect new act
        act_match = act_pattern.match(line)
        if act_match:
            # Finalize previous act
            if current_act:
                current_chapter["acts"].append({
                    "number": current_act,
                    "text": "\n".join(current_act_text).strip()
                })
            # Start new act
            current_act = act_match.group(1)
            current_act_text = [line]
            continue

        # 3. Otherwise, part of current act
        if current_act:
            current_act_text.append(line)

    # Finalize last act and chapter
    if current_chapter:
        if current_act:
            current_chapter["acts"].append({
                "number": current_act,
                "text": "\n".join(current_act_text).strip()
            })
        data.append(current_chapter)

    return data


def main():
    pdf_path = "BNS.pdf"
    output_path = "bns_clean.json"

    print("Extracting chapters and acts...")
    data = extract_chapters_acts(pdf_path)

    with open(output_path, "w", encoding="utf-8") as f:
        json.dump(data, f, indent=2, ensure_ascii=False)

    print(f"\n✅ Extraction complete. Saved to {output_path}")
    print(f"📘 Chapters found: {len(data)}")
    for ch in data:
        print(f" - {ch['chapter_code']} ({len(ch['acts'])} acts)")


if __name__ == "__main__":
    main()