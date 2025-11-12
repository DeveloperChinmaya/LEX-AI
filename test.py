# import fitz

# doc= fitz.open("./BNS.pdf")

# page= doc[97]
# lines= page.get_text("text").split("\n")


import fitz  # PyMuPDF

doc = fitz.open("bns.pdf")
page=doc[97]
blocks = page.get_text("blocks")
    
    # Get median width of the page (main column is wide, side notes are narrow)
main_blocks = [
        b for b in blocks
        if (b[2] - b[0]) > 0.5 * page.rect.width   # keep wide blocks only
        and b[1] < page.rect.height * 0.9          # skip footer
        and b[1] > page.rect.height * 0.05         # skip header
    ]
    
    # Sort by vertical position (top to bottom)
main_blocks.sort(key=lambda b: b[1])
    
    # Merge them
main_text = "\n".join(b[4] for b in main_blocks)
    

    
print(main_text)  # preview first 500 chars


