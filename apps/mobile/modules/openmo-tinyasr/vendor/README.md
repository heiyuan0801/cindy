# TinyASR for OpenMo

The desktop and mobile recognizers use [TinyASR at c2e03f26](https://github.com/dkaraush/tinyasr/tree/c2e03f26442ab2e4b9e14c3919a85eede2f86d84). The engine is licensed under [Apache 2.0](LICENSE).

- Desktop ships the upstream `web/tinyasr.wasm` beside the offline ASR worker. Its SHA-256 is `feaf674f85b66ff80243397f3c10f103d5eef92ffae277490601ea45af2eb0e7`.
- The mobile source archive contains only the upstream `Cargo.toml`, `LICENSE`, `include/tinyasr.h` and Rust sources under `src/`. Its SHA-256 is `104df2d1dbaff94ba7e1ae843dc75801d8137901f49864a04bdbeacca07ce703`. The build verifies the archive and compiles the C API offline with Cargo. Install the Rust targets for the requested device and simulator architectures before building. The iOS prebuild prepares the XCFramework before CocoaPods resolves the pod. The Android Gradle task prepares the static libraries before CMake runs.
- Model weights are downloaded only on request. The catalog in `packages/voice-input-core/src/tinyAsrCatalog.json` records the Git blob IDs, byte lengths, expanded lengths and SHA-256 digests for the language packs and the shared [Silero VAD](https://github.com/snakers4/silero-vad) detector. The latter uses the MIT license.

For an engine update, refresh the source archive, WASM, pinned revision and model catalog together. Check both native and desktop decoder output on the same 16 kHz mono samples and regenerate third-party notices.
