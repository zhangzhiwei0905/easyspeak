# Install The Voice Update On iOS

Run from the repository root:

```sh
npm ci
npm --prefix web ci
EASYSPEAK_CONVERSATION=1 npm run build:mobile
npx cap sync ios
npm run open:ios
```

Use the mobile build, not the normal PWA output. It uses the HTTPS production
API and disables service-worker registration inside the native shell.
The iOS project uses Swift Package Manager; generated `public` assets,
Capacitor configuration and Xcode personal state are not source files.

In Xcode, select the App target, your signing team and the connected iPhone,
then Run. Keep the existing bundle identifier when updating the installed app.
`Info.plist` includes `NSMicrophoneUsageDescription` for English voice practice.
Never put ElevenLabs credentials into the native project or frontend bundle.

After installation, open Profile -> voice conversation, allow the microphone,
speak, interrupt the agent once, then end the call. Installation alone is not
proof of speech recognition, interruption or device audio quality.

The user confirmed iOS integration and requested task archival. Agent/token,
remote audio and resource cleanup have automated evidence; physical speech and
natural interruption are not independently claimed as verified.
