package ir.neowave.mobile;

import java.io.BufferedWriter;
import java.io.IOException;
import java.io.OutputStream;
import java.io.OutputStreamWriter;
import java.nio.charset.StandardCharsets;
import java.util.List;
import java.util.zip.ZipEntry;
import java.util.zip.ZipOutputStream;

final class WorkbookExport {
    private static final String SHEETS = "http://schemas.openxmlformats.org/spreadsheetml/2006/main";
    private static final String DOCUMENT = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
    private static final String PACKAGE = "http://schemas.openxmlformats.org/package/2006/relationships";
    private static final String CONTENT = "http://schemas.openxmlformats.org/package/2006/content-types";
    private static final String DECLARATION = "<?xml version=\"1.0\" encoding=\"UTF-8\"?>";

    private WorkbookExport() {}

    static void write(OutputStream destination, String tab, List<String[]> rows) throws IOException {
        String sheetName = tab.replaceAll("[\\[\\]:*?/\\\\]", "_").replaceAll("^'+|'+$", "").trim();
        if (sheetName.isEmpty()) sheetName = "Cash";
        int length = sheetName.codePointCount(0, sheetName.length());
        sheetName = sheetName.substring(0, sheetName.offsetByCodePoints(0, Math.min(31, length)));

        try (ZipOutputStream zip = new ZipOutputStream(destination)) {
            part(zip, "[Content_Types].xml", "<Types xmlns=\"" + CONTENT + "\">"
                    + "<Default Extension=\"rels\" ContentType=\"application/vnd.openxmlformats-package.relationships+xml\"/>"
                    + "<Default Extension=\"xml\" ContentType=\"application/xml\"/>"
                    + "<Override PartName=\"/xl/workbook.xml\" ContentType=\"application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml\"/>"
                    + "<Override PartName=\"/xl/worksheets/sheet1.xml\" ContentType=\"application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml\"/>"
                    + "</Types>");
            part(zip, "_rels/.rels", "<Relationships xmlns=\"" + PACKAGE + "\">"
                    + relationship("officeDocument", "xl/workbook.xml") + "</Relationships>");
            part(zip, "xl/workbook.xml", "<workbook xmlns=\"" + SHEETS + "\" xmlns:r=\"" + DOCUMENT + "\">"
                    + "<sheets><sheet name=\"" + xml(sheetName) + "\" sheetId=\"1\" r:id=\"rId1\"/></sheets></workbook>");
            part(zip, "xl/_rels/workbook.xml.rels", "<Relationships xmlns=\"" + PACKAGE + "\">"
                    + relationship("worksheet", "worksheets/sheet1.xml") + "</Relationships>");

            zip.putNextEntry(new ZipEntry("xl/worksheets/sheet1.xml"));
            BufferedWriter writer = new BufferedWriter(new OutputStreamWriter(zip, StandardCharsets.UTF_8));
            writer.write(DECLARATION + "<worksheet xmlns=\"" + SHEETS + "\"><sheetData><row r=\"1\">");
            writer.write(cell("A1", "Date") + cell("B1", "Cash") + cell("C1", "Hint") + "</row>");
            int rowNumber = 2;
            for (String[] row : rows) {
                double price = Double.parseDouble(row[1]);
                if (!Double.isFinite(price) || price <= 0) throw new IOException("Invalid price");
                writer.write("<row r=\"" + rowNumber + "\">");
                writer.write(cell("A" + rowNumber, row[0]));
                writer.write("<c r=\"B" + rowNumber + "\" t=\"n\"><v>" + price + "</v></c>");
                writer.write(cell("C" + rowNumber, row[2]));
                writer.write("</row>");
                rowNumber++;
            }
            writer.write("</sheetData></worksheet>");
            writer.flush();
            zip.closeEntry();
        }
    }

    private static void part(ZipOutputStream zip, String name, String content) throws IOException {
        zip.putNextEntry(new ZipEntry(name));
        zip.write((DECLARATION + content).getBytes(StandardCharsets.UTF_8));
        zip.closeEntry();
    }

    private static String relationship(String type, String target) {
        return "<Relationship Id=\"rId1\" Type=\"" + DOCUMENT + "/" + type + "\" Target=\"" + target + "\"/>";
    }

    private static String cell(String reference, String value) {
        return "<c r=\"" + reference + "\" t=\"inlineStr\"><is><t xml:space=\"preserve\">"
                + xml(value) + "</t></is></c>";
    }

    private static String xml(String value) {
        StringBuilder escaped = new StringBuilder();
        value.codePoints().forEach(code -> {
            switch (code) {
                case '&': escaped.append("&amp;"); break;
                case '<': escaped.append("&lt;"); break;
                case '>': escaped.append("&gt;"); break;
                case '"': escaped.append("&quot;"); break;
                case '\r': escaped.append("&#13;"); break;
                default:
                    if (code == 9 || code == 10 || (code >= 32 && code <= 0xd7ff)
                            || (code >= 0xe000 && code <= 0xfffd) || code >= 0x10000) {
                        escaped.appendCodePoint(code);
                    }
            }
        });
        return escaped.toString();
    }
}
