RtMidi 6.0.0, unmodified RtMidi.h and RtMidi.cpp from
https://github.com/thestk/rtmidi/tree/6.0.0 .

Copyright and permissive license are included at the top of both source files.
Native server builds use Windows Multimedia or Linux ALSA. The browser/WASM
build has no dependency on RtMidi. Linux needs the ALSA development package;
without it the server still builds and reports native MIDI as unavailable.
