# VTube Studio Mobile v0.2 (experimental)

## What this build includes
- Installable PWA shell for Android Chrome.
- VRM avatar import (user supplies their own model).
- MediaPipe single-camera pose + two-hand landmark tracking.
- Experimental VRM retargeting for torso, arms, legs and finger curl.
- Basic smoothing for body motion.
- Image/video backgrounds.
- Background music and optional microphone mix.
- Browser recording to WebM.
- GitHub Actions workflow that generates a debug Android APK.

## Run the browser version
Serve this folder over HTTPS. Camera and microphone permissions generally require HTTPS or localhost. GitHub Pages is suitable:
1. Push this project to a GitHub repository on branch `main`.
2. Open Settings -> Pages.
3. Select Deploy from a branch, `main`, and `/(root)`.
4. Open the Pages HTTPS URL in Android Chrome.
5. Allow camera access and import a VRM avatar.

## Build the APK
The repository includes `.github/workflows/android-apk.yml`. Push to `main` or run Actions -> Build Android APK -> Run workflow. Download the generated `vtube-studio-mobile-debug-apk` artifact from the workflow run.

This is a debug APK, not a Play Store release. It is unsigned for distribution purposes and Android may show a warning when installing it. A release APK needs a signing key and a separate release build.

## Single-camera limitations
A single RGB camera provides 2D landmarks and approximate pose, not true multi-view 3D capture. Tracking can lose hands/feet when occluded or outside the frame. Finger tracking is approximate and needs both hands visible, close enough to the camera. This prototype is not yet a dance-grade motion-capture system.

## Important recording note
Browser MediaRecorder exports WebM for broad compatibility. Convert/edit in CapCut if MP4 is needed. Background music is mixed into the recording; audio capture behaviour depends on browser support.

## Privacy
Camera and microphone streams are requested only after the user taps Start or Mic. Tracking runs in the browser. MediaPipe model files and libraries are fetched from public CDNs on first use.
