# CS Department Portal for Android

This Android wrapper opens the live portal at:

https://computer-science-main.vercel.app/

The app uses Android System WebView, so normal website deployments appear inside the app without requiring an APK rebuild. Student sign-in, forum activity, forms, and remote content need an internet connection.

## Build

Requires JDK 17, Android SDK Platform 35, and Gradle 8.9.

From this directory:

```bash
gradle :app:assembleDebug
```

APK output:

```
app/build/outputs/apk/debug/app-debug.apk
```

The automated preview workflow publishes a debug-signed APK. It is suitable for installation testing, not as a permanent production signing identity. A stable release signing key must be configured in GitHub Actions secrets before publishing upgrade-compatible production APKs.

The application ID is `com.gracevalley.csdeptportal`. The supplied 3.3 KB APK did not provide a usable project or signing key, so this is a fresh app package rather than a verified in-place update of that binary.
