# Vendored dependencies

- nlohmann/json 3.12.0, MIT license: https://github.com/nlohmann/json/tree/v3.12.0
- miniaudio 0.11.23, public domain or MIT-0: https://github.com/mackron/miniaudio/tree/0.11.23
- Steinberg VST3 pluginterfaces, MIT license, commit
  `4f547e8e102b47de4a8b8aaf343c73b700786372`:
  https://github.com/steinbergmedia/vst3_pluginterfaces/tree/4f547e8e102b47de4a8b8aaf343c73b700786372
  (unmodified `base`, `vst` and `gui` interface directories in `vst3/pluginterfaces`;
  only headers are used, by the native Windows host and its test plugin).

JSON is used only by the control engine. miniaudio is used only by the native host.
The respective license notices are preserved in the distributed headers and accompanying files.
