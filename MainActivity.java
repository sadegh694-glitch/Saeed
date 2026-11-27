package ir.neowave.mobile;

import android.app.Activity;
import android.content.Intent;
import android.graphics.Color;
import android.os.Bundle;
import android.net.Uri;
import android.database.Cursor;
import android.provider.OpenableColumns;
import android.webkit.JavascriptInterface;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceRequest;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.Toast;
import java.io.ByteArrayInputStream;
import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.List;
import java.util.LinkedHashMap;
import java.util.Map;
import java.util.zip.ZipEntry;
import java.util.zip.ZipInputStream;
import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

public final class MainActivity extends Activity {
    private static final String HOME = "file:///android_asset/index.html";
    private static final int EXPORT = 1;
    private static final int IMPORT_SYMBOL = 2;
    private static final int IMPORT_BACKUP = 3;
    private static final int BACKUP_LIMIT = 20_000_000;
    private static final String XLSX = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";
    private static final int SOURCE_LIMIT = 3_000_000;
    private static final int WORKBOOK_LIMIT = 6_000_000;
    private WebView web;
    private String pendingSymbolFile;
    private boolean pendingBackupFile;
    private String pendingExport;
    private String pendingExportTab;
    private boolean pageReady;
    private final List<String> pendingCallbacks = new ArrayList<>();

    @Override
    public void onCreate(Bundle state) {
        super.onCreate(state);
        if (state != null) {
            pendingSymbolFile = state.getString("symbolFile");
            pendingBackupFile = state.getBoolean("backupFile");
            pendingExport = state.getString("export");
            pendingExportTab = state.getString("exportTab");
        }
        getWindow().setStatusBarColor(Color.rgb(11, 20, 33));
        getWindow().setNavigationBarColor(Color.rgb(11, 20, 33));
        web = new WebView(this);
        web.setBackgroundColor(Color.rgb(11, 20, 33));
        web.getSettings().setJavaScriptEnabled(true);
        web.getSettings().setDomStorageEnabled(true);
        web.getSettings().setAllowContentAccess(false);
        web.getSettings().setAllowFileAccess(false);
        web.getSettings().setBlockNetworkLoads(true);
        web.setWebViewClient(new WebViewClient() {
            @Override
            public void onPageFinished(WebView view, String url) {
                if (!HOME.equals(url) || pageReady) return;
                pageReady = true;
                for (String callback : pendingCallbacks) web.evaluateJavascript(callback, null);
                pendingCallbacks.clear();
            }

            @Override
            public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
                return !HOME.equals(request.getUrl().toString());
            }
        });
        web.setWebChromeClient(new WebChromeClient());
        web.addJavascriptInterface(new ExportBridge(), "NeoWaveAndroid");
        setContentView(web);
        web.loadUrl(HOME);
    }

    private final class ExportBridge {
        @JavascriptInterface
        public void openSymbolFile(String token) {
            runOnUiThread(() -> {
                if (pendingSymbolFile != null) {
                    importError(token, "یک فایل‌خوان در حال اجراست.");
                    return;
                }
                pendingSymbolFile = token;
                Intent intent = new Intent(Intent.ACTION_OPEN_DOCUMENT);
                intent.addCategory(Intent.CATEGORY_OPENABLE);
                intent.setType("*/*");
                try {
                    startActivityForResult(intent, IMPORT_SYMBOL);
                } catch (android.content.ActivityNotFoundException error) {
                    pendingSymbolFile = null;
                    importError(token, "فایل‌خوان اندروید در دسترس نیست.");
                }
            });
        }

        @JavascriptInterface
        public void openBackupFile() {
            runOnUiThread(() -> {
                if (pendingBackupFile || pendingSymbolFile != null) return;
                pendingBackupFile = true;
                Intent intent = new Intent(Intent.ACTION_OPEN_DOCUMENT);
                intent.addCategory(Intent.CATEGORY_OPENABLE);
                intent.setType("application/json");
                try { startActivityForResult(intent, IMPORT_BACKUP); }
                catch (android.content.ActivityNotFoundException error) {
                    pendingBackupFile = false;
                    showMessage("فایل‌خوان پشتیبان در دسترس نیست.");
                }
            });
        }

        @JavascriptInterface
        public void saveProject(String json, String filename) {
            runOnUiThread(() -> chooseOutput(json, filename, null));
        }

        @JavascriptInterface
        public void saveWorkbook(String json, String filename, String tab) {
            runOnUiThread(() -> chooseOutput(json, filename, tab));
        }
    }

    private void chooseOutput(String json, String filename, String tab) {
        if (pendingExport != null) return;
        pendingExport = json;
        pendingExportTab = tab;
        Intent intent = new Intent(Intent.ACTION_CREATE_DOCUMENT);
        intent.addCategory(Intent.CATEGORY_OPENABLE);
        intent.setType(tab == null ? "application/octet-stream" : XLSX);
        intent.putExtra(Intent.EXTRA_TITLE, filename);
        try {
            startActivityForResult(intent, EXPORT);
        } catch (android.content.ActivityNotFoundException error) {
            pendingExport = pendingExportTab = null;
            showMessage("برنامه‌ای برای ذخیرهٔ فایل در دسترس نیست.");
        }
    }

    @Override
    protected void onSaveInstanceState(Bundle state) {
        super.onSaveInstanceState(state);
        if (pendingExport != null && pendingExport.length() < 100000) {
            state.putString("export", pendingExport);
            state.putString("exportTab", pendingExportTab);
        }
        state.putString("symbolFile", pendingSymbolFile);
        state.putBoolean("backupFile", pendingBackupFile);
    }

    @Override
    protected void onActivityResult(int requestCode, int resultCode, Intent data) {
        super.onActivityResult(requestCode, resultCode, data);
        if (requestCode == IMPORT_BACKUP) {
            pendingBackupFile = false;
            if (resultCode != RESULT_OK || data == null || data.getData() == null) return;
            Uri source = data.getData();
            new Thread(() -> {
                try (InputStream input = getContentResolver().openInputStream(source)) {
                    String content = new String(readLimited(input, BACKUP_LIMIT, true), StandardCharsets.UTF_8);
                    runOnUiThread(() -> {
                        if (isDestroyed()) return;
                        sendCallback("beginBackupImport()");
                        for (int begin = 0; begin < content.length();) {
                            int end = Math.min(begin + 12000, content.length());
                            if (end < content.length() && Character.isHighSurrogate(content.charAt(end - 1))) end--;
                            sendCallback("receiveBackupPart(" + jsString(content.substring(begin, end)) + ")");
                            begin = end;
                        }
                        sendCallback("finishBackupImport()");
                    });
                } catch (IOException | SecurityException error) {
                    runOnUiThread(() -> showMessage("خواندن پشتیبان ناموفق بود یا فایل بیش از ۲۰ مگابایت است."));
                }
            }, "NeoWave-backup-import").start();
            return;
        }
        if (requestCode == IMPORT_SYMBOL) {
            String token = pendingSymbolFile;
            pendingSymbolFile = null;
            if (token == null) return;
            if (resultCode != RESULT_OK || data == null || data.getData() == null) {
                importError(token, "انتخاب فایل لغو شد.");
                return;
            }
            Uri uri = data.getData();
            new Thread(() -> importSymbol(token, uri), "NeoWave-symbol-import").start();
            return;
        }
        if (requestCode != EXPORT) return;
        String project = pendingExport;
        String tab = pendingExportTab;
        pendingExport = pendingExportTab = null;
        if (project == null || resultCode != RESULT_OK || data == null || data.getData() == null) return;
        Uri target = data.getData();
        new Thread(() -> writeExport(target, project, tab), "NeoWave-file-export").start();
    }

    private void writeExport(Uri destination, String content, String tab) {
        try (OutputStream stream = getContentResolver().openOutputStream(destination)) {
            if (stream == null) throw new IOException("No output stream");
            if (tab == null) {
                stream.write(content.getBytes(StandardCharsets.UTF_8));
            } else {
                JSONArray parsed = new JSONArray(content);
                List<String[]> rows = new ArrayList<>(parsed.length());
                for (int i = 0; i < parsed.length(); i++) {
                    JSONArray row = parsed.getJSONArray(i);
                    rows.add(new String[] {row.getString(0), row.getString(1), row.optString(2)});
                }
                WorkbookExport.write(stream, tab, rows);
            }
        } catch (IOException | JSONException | IllegalArgumentException | SecurityException error) {
            runOnUiThread(() -> showMessage("ذخیرهٔ فایل انجام نشد. دوباره تلاش کنید."));
            return;
        }
        runOnUiThread(() -> showMessage(tab == null ? "فایل NeoWave ذخیره شد." : "فایل Excel ذخیره شد."));
    }

    private String documentName(Uri uri) {
        try (Cursor cursor = getContentResolver().query(uri, new String[] {OpenableColumns.DISPLAY_NAME},
                null, null, null)) {
            if (cursor != null && cursor.moveToFirst() && !cursor.isNull(0)) return cursor.getString(0);
        } catch (RuntimeException ignored) {}
        String last = uri.getLastPathSegment();
        return last == null ? "" : last.replaceFirst("^[^:/]+:", "");
    }

    private static byte[] readLimited(InputStream source, int limit, boolean keep) throws IOException {
        if (source == null) throw new IOException("Missing input");
        byte[] buffer = new byte[8192];
        ByteArrayOutputStream result = keep ? new ByteArrayOutputStream() : null;
        int total = 0;
        int count;
        while ((count = source.read(buffer)) != -1) {
            total += count;
            if (total > limit) throw new IOException("Input too large");
            if (keep) result.write(buffer, 0, count);
        }
        return keep ? result.toByteArray() : new byte[total];
    }

    private void importSymbol(String token, Uri uri) {
        try {
            String filename = documentName(uri);
            byte[] source;
            try (InputStream input = getContentResolver().openInputStream(uri)) {
                source = readLimited(input, SOURCE_LIMIT, true);
            }
            boolean workbook = source.length >= 4 && source[0] == 'P' && source[1] == 'K'
                    && source[2] == 3 && source[3] == 4;
            if (!workbook && filename.toLowerCase(java.util.Locale.ROOT).endsWith(".xlsx")) {
                runOnUiThread(() -> importError(token, "ساختار فایل XLSX معتبر نیست."));
                return;
            }
            Map<String, String> files = new LinkedHashMap<>();
            if (workbook) {
                int total = 0;
                int entries = 0;
                try (ZipInputStream zip = new ZipInputStream(new ByteArrayInputStream(source))) {
                    ZipEntry entry;
                    while ((entry = zip.getNextEntry()) != null) {
                        if (++entries > 400) throw new IOException("Too many workbook parts");
                        String name = entry.getName();
                        boolean retain = name.equals("xl/workbook.xml")
                                || name.equals("xl/_rels/workbook.xml.rels")
                                || name.equals("xl/sharedStrings.xml")
                                || name.matches("xl/(worksheets|drawings|charts|theme)/([_a-z]+/)?[^/]+[.]xml([.]rels)?");
                        byte[] part = readLimited(zip, WORKBOOK_LIMIT - total, retain);
                        total += part.length;
                        if (retain) files.put(name, new String(part, StandardCharsets.UTF_8));
                    }
                }
            } else {
                if (source.length >= 4 && (source[0] & 255) == 0xd0 && (source[1] & 255) == 0xcf) {
                    runOnUiThread(() -> importError(token, "فایل قدیمی XLS را ابتدا به XLSX یا CSV تبدیل کن."));
                    return;
                }
                boolean utf16 = source.length >= 2 && (((source[0] & 255) == 0xff && (source[1] & 255) == 0xfe)
                        || ((source[0] & 255) == 0xfe && (source[1] & 255) == 0xff));
                files.put("csv", new String(source, utf16 ? StandardCharsets.UTF_16 : StandardCharsets.UTF_8));
            }
            runOnUiThread(() -> {
                if (isDestroyed()) return;
                for (Map.Entry<String, String> file : files.entrySet()) {
                    String content = file.getValue();
                    for (int begin = 0; begin < content.length(); ) {
                        int end = Math.min(begin + 16000, content.length());
                        if (end < content.length() && Character.isHighSurrogate(content.charAt(end - 1))) end--;
                        sendCallback("receiveSymbolPart(" + jsString(token) + ","
                                + jsString(file.getKey()) + "," + jsString(content.substring(begin, end)) + ")");
                        begin = end;
                    }
                }
                sendCallback("finishSymbolImport(" + jsString(token) + ","
                        + jsString(workbook ? "xlsx" : "csv") + ",null," + jsString(filename) + ")");
            });
        } catch (IOException | SecurityException error) {
            runOnUiThread(() -> importError(token, "فایل خوانده نشد یا از حد مجاز بزرگ‌تر است."));
        }
    }

    private String jsString(String value) {
        return JSONObject.quote(value).replace("\u2028", "\\u2028").replace("\u2029", "\\u2029");
    }

    private void sendCallback(String script) {
        if (isDestroyed()) return;
        if (pageReady) web.evaluateJavascript(script, null);
        else pendingCallbacks.add(script);
    }

    private void importError(String token, String error) {
        sendCallback("finishSymbolImport(" + jsString(token) + ",null," + jsString(error) + ")");
    }

    private void showMessage(String message) {
        Toast.makeText(this, message, Toast.LENGTH_LONG).show();
    }
}
