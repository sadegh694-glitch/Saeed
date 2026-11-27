# ساخت APK واقعی در ویندوز

این پروژه یک برنامه Android Java + WebView است و با اسکریپت `build.sh` ساخته می‌شود؛ پروژه Gradle ندارد.

## پیش‌نیازها
1. Android Studio را از https://developer.android.com/studio نصب کنید.
2. از Tools > SDK Manager، بسته‌های **Android SDK Platform** (برای نمونه API 35 یا 36)، **Android SDK Build-Tools** و **Android SDK Command-line Tools** را نصب کنید.
3. JDK 17 یا بالاتر و محیط Bash (WSL یا Git Bash) داشته باشید. دستور `javac -version` باید کار کند.
4. برای ساخت با `build.sh`، متغیرهای `ANDROID_BUILD_TOOLS` و `ANDROID_PLATFORM_JAR` را به مسیر ابزارها و android.jar نصب‌شده تنظیم کنید.
5. برای امضای APK، کلید keystore لازم است. **کلید و رمز را در چت نفرستید.** کلید امضای نسخه ۲.۱ اگر در دسترس باشد، برای نصب نسخه جدید روی همان برنامه لازم است.

## نمونه فرمان (در WSL یا Git Bash، مسیرها را اصلاح کنید)
```bash
export ANDROID_BUILD_TOOLS='/path/to/Android/Sdk/build-tools/36.0.0'
export ANDROID_PLATFORM_JAR='/path/to/Android/Sdk/platforms/android-36/android.jar'
export NEOWAVE_KEYSTORE='/secure/location/neowave.jks'
export NEOWAVE_PASSWORD_FILE='/secure/location/password.txt'
bash build.sh "$PWD/NeoWave_Mobile_2_2.apk"
```

`build.sh` از نام alias `neowave` استفاده می‌کند. اگر alias متفاوت است باید با alias واقعی جایگزین شود.

## اگر کلید قبلی را ندارید
با کلید جدید می‌توانید APK آزمایشی بسازید، ولی Android معمولاً اجازه نصب آن روی برنامه قبلی با همان شناسه بسته را نمی‌دهد. **قبل از حذف نسخه قبلی، از داخل برنامه فایل پشتیبان JSON بگیرید و فایل را خارج از گوشی هم نگه دارید.** می‌توانید نسخه آزمایشی را با شناسه بسته متفاوت بسازید تا کنار نسخه اصلی نصب شود؛ این تغییر باید در سورس Java و Manifest هماهنگ انجام شود.

## کنترل خروجی
- پس از ساخت، خروجی `apksigner verify --print-certs` را بررسی کنید.
- APK را روی گوشی آزمایش کنید: وارد کردن XLSX، تغییر تایم‌فریم، رسم و ذخیره، خروجی پشتیبان، بازیابی آزمایشی.
- این پروژه در محیط چت به دلیل نبود Android SDK و کلید امضا، فعلاً APK قابل نصب تولید نکرده است.
