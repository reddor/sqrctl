namespace {
Json speech_bank() {
    const auto row = [](const char* text, int pitch) {
        return Json{{"text", text}, {"note", pitch}, {"beat", 0}, {"duration", 1}};
    };
    return {{"patterns", {{{"id", "a"}, {"length", 1}, {"syllables", {row("aa", 48)}}},
                           {{"id", "b"}, {"length", 1}, {"syllables", {row("s", 54)}}}}},
            {"slots", {"a", "b"}},
            {"clips", {{{"id", "intro"}, {"pattern", "a"}, {"beat", 0}, {"length", 4}, {"transpose", 2}}}}};
}
void speech_tests() {
    test("empty speech lanes accept wiring and cannot be placed inside an instrument", [] {
        const auto d = document(Json::array({node("vox", "sequencer.speech"), node("m", "midi.output"),
                                             wire("events", "vox", "midi", "m", "in")}));
        const auto plan = compile(d);
        CHECK(plan.sequences.size() == 1 && plan.sequences[0].events.empty());
        CHECK(plan.automation.size() == 5);
        bool rejected = false;
        try {
            document(Json::array({node("synth", "instrument"),
                                  node("vox", "sequencer.speech", Json::object(), "synth", speech_bank())}));
        } catch (const Error&) { rejected = true; }
        CHECK(rejected);
    });
    test("speech compiles to one note bank and five ordinary sparse controls", [] {
        auto data = speech_bank();
        auto d = document(Json::array({node("vox", "sequencer.speech", Json::object(), "root", data)}));
        auto& n = d.nodes.at("vox");
        const auto speech = compile_speech(n);
        CHECK(speech.sequence.events.size() == 8);
        CHECK(((speech.sequence.events[0].data >> 8) & 127) == 50);
        CHECK(speech.controls.size() == 5);
        CHECK(speech.controls.at("formants").targets.size() == 3);
        for (const auto& [port, lane] : speech.controls) {
            CHECK(lane.key == speech.sequence.source);
            CHECK(lane.clips[0].transpose == 0);
            CHECK(lane.patterns[0].key == speech.sequence.patterns[0].key);
        }
        auto& s = n.data["patterns"][0]["syllables"][0];
        s["text"] = "Stro";
        const auto automatic = compile_speech(n);
        s["phonemes"] = "s T r OW";
        CHECK(automatic.controls == compile_speech(n).controls);
        s["articulation"] = 1;
        CHECK(automatic.controls != compile_speech(n).controls);
        s["phonemes"] = "HHZ";
        bool rejected = false;
        try { d.validate(); } catch (const Error&) { rejected = true; }
        CHECK(rejected);
    });
    test("a polyphonic speech roll shares one lyric independent of note boundaries", [] {
        auto d = document(Json::array({node("vox", "sequencer.speech", Json::object(), "root", speech_bank())}));
        auto& n = d.nodes.at("vox");
        auto& p = n.data["patterns"][0];
        p["syllables"] = {{{"text", "give"}, {"beat", 0}, {"duration", .5}},
                          {{"text", "me"}, {"beat", .5}, {"duration", .5}}};
        const auto legacy = compile_speech(n);
        p["notes"] = {{{"note", 48}, {"beat", 0}, {"duration", 1}},
                      {{"note", 55}, {"beat", 0}, {"duration", .75}, {"channel", 3}, {"velocity", 95}},
                      {{"note", 52}, {"beat", .75}, {"duration", .25}}};
        const auto chord = compile_speech(n);
        CHECK(chord.controls == legacy.controls);
        CHECK(chord.sequence.patterns[0].events.size() == 6);
        CHECK(chord.sequence.events.size() == 24);
        CHECK(chord.sequence.events[1].data == (0x93 | 57 << 8 | 95 << 16));
        CHECK(chord.sequence.events[2].beat == .75);
        p["syllables"][1]["text"] = "you";
        const auto changed = compile_speech(n);
        CHECK(changed.controls != chord.controls && changed.sequence == chord.sequence);
        p["notes"] = Json::array();
        CHECK(compile_speech(n).sequence.events.empty());
        p["notes"] = {48, 50};
        bool rejected = false;
        try { d.validate(); } catch (const Error&) { rejected = true; }
        CHECK(rejected);
    });
    test("singing sustains vowels at unison and applies delayed vibrato only when requested", [] {
        auto d = document(Json::array({node("vox", "sequencer.speech", Json::object(), "root", speech_bank())}));
        auto& n = d.nodes.at("vox");
        auto& p = n.data["patterns"][0];
        p["mode"] = "sing";
        p["length"] = 4;
        auto& s = p["syllables"][0];
        s["duration"] = 4;
        s["text"] = "day";
        const auto held = compile_speech(n);
        const auto& tract = held.controls.at("formants").patterns[0].points;
        CHECK(tract[tract.size()-2].beat > 3.5 && tract[tract.size()-2].values[0] == 510);
        CHECK(tract.back().values[0] == 275);
        CHECK(held.controls.at("hiss").patterns[0].points.back().beat < .2);
        for (const auto& point : held.controls.at("accent").patterns[0].points)
            CHECK(std::abs(.968 + .14 * point.values[0] - 1) < 1e-6);
        p["vibrato"] = .6;
        const auto sung = compile_speech(n);
        const auto& pitch = sung.controls.at("accent").patterns[0].points;
        CHECK(pitch.size() > 10 && pitch.front().values == pitch.back().values);
        CHECK(pitch[1].beat == .4 && pitch[3].values[0] > pitch[1].values[0] && pitch[6].values[0] < pitch[1].values[0]);
        CHECK(held.sequence == sung.sequence && held.controls.at("formants") == sung.controls.at("formants"));
        for (const auto& args : {Json{{"mode","whisper"}}, Json{{"vibrato",1.01}}}) {
            p["mode"] = "sing";
            p.update(args);
            bool rejected = false;
            try { d.validate(); } catch (const Error&) { rejected = true; }
            CHECK(rejected);
        }
    });
    test("English words and explicit phones agree", [] {
        auto d = document(Json::array({node("vox", "sequencer.speech", Json::object(), "root", speech_bank())}));
        auto& n = d.nodes.at("vox");
        auto& s = n.data["patterns"][0]["syllables"][0];
        for (const auto& [word, sound] : std::map<std::string,std::string>{
                 {"Daisy","D EY Z IY"}, {"bicycle","B AY S IH K AH L"}, {"two","T UW"}, {"night","N AY T"},
                 {"ride","R AY D"}, {"city","S IH T IY"}, {"give","G IH V"}, {"the","DH AH"}, {"quick","K W IH K"}}) {
            s["text"] = word;
            s.erase("phonemes");
            const auto guessed = compile_speech(n);
            s["phonemes"] = sound;
            CHECK(guessed.controls == compile_speech(n).controls);
        }
    });
    test("held speech chords articulate new words without retriggering MIDI", [] {
        auto bank = speech_bank();
        auto& pattern = bank["patterns"][0];
        pattern["notes"] = {{{"note", 45}, {"beat", 0}, {"duration", 1}},
                            {{"note", 52}, {"beat", 0}, {"duration", 1}}};
        pattern["syllables"] = {{{"text", "ah"}, {"beat", 0}, {"duration", .5}},
                                {{"text", "s"}, {"beat", .5}, {"duration", .5}}};
        const auto d = document(Json::array({
            node("v", "sequencer.speech", Json::object(), "root", bank),
            node("m", "midi.output"), node("pair", "channel.merge"), node("out", "audio.output"),
            wire("notes", "v", "midi", "m", "in"), wire("tone", "v", "voicing", "pair", "a"),
            wire("air", "v", "hiss", "pair", "b"), wire("mix", "pair", "out", "out", "in")}));
        auto r = std::make_unique<Renderer>();
        const auto plan = decode_plan(encode_plan(compile(d)));
        r->submit(std::make_unique<PreparedPlan>(plan));
        launch(*r, plan.sequences.front().source, "a", 0, 1, false);
        const auto audio = render(*r, 18000);
        const auto notes = midi_events(*r);
        CHECK(notes.size() == 2 && ((notes[0].data >> 8) & 127) == 45 && ((notes[1].data >> 8) & 127) == 52);
        CHECK(audio[0][6000] > .5f && audio[1][6000] == 0);
        CHECK(audio[0].back() == 0 && audio[1].back() > .2f);
        render(*r, 6100);
        const auto releases = midi_events(*r);
        CHECK(releases.size() == 2 && (releases[0].data & 0xf0) == 0x80 && (releases[1].data & 0xf0) == 0x80);
    });
    test("speech Live overrides, stops and returns share one launch after plan transfer", [] {
        const auto d = document(Json::array({
            node("v", "sequencer.speech", Json::object(), "root", speech_bank()),
            node("m", "midi.output"), node("pair", "channel.merge"), node("out", "audio.output"),
            wire("notes", "v", "midi", "m", "in"), wire("tone", "v", "voicing", "pair", "a"),
            wire("air", "v", "hiss", "pair", "b"), wire("mix", "pair", "out", "out", "in")}));
        auto r = std::make_unique<Renderer>();
        const auto plan = decode_plan(encode_plan(compile(d)));
        r->submit(std::make_unique<PreparedPlan>(plan));
        auto key = plan.sequences.front().source;
        launch(*r, key, "b");
        auto audio = render(*r, 7200);
        const auto notes = midi_events(*r);
        CHECK(notes.size() == 1 && ((notes[0].data >> 8) & 127) == 54);
        CHECK(audio[0].back() == 0 && audio[1].back() > .2f);
        PerformanceEvent event;
        unsigned applied = 0;
        while (r->poll_performance(event)) applied += event.kind == PerformanceKind::applied;
        CHECK(applied == 1);
        launch(*r, key, "", 0, 2);
        audio = render(*r, 64);
        CHECK(audio[0].back() == 0 && audio[1].back() == 0);
        launch(*r, key, "", 0, 0);
        audio = render(*r, 128);
        CHECK(audio[0].back() > .5f && audio[1].back() == 0);
        launch(*r, key, "b", 0, 1, false);
        audio = render(*r, 24500);
        CHECK(audio[1][6400] > .2f && audio[1].back() == 0 && audio[0].back() == 0);
    });
    test("speech edits reject overlaps atomically and coexist with note-only updates", [] {
        Engine e;
        auto bank = speech_bank();
        edit(e, Json::array({node("v", "sequencer.speech", Json::object(), "root", bank),
                             node("seq", "sequencer", Json::object(), "root", note_bank()),
                             node("out", "audio.output"), wire("a", "v", "hiss", "out", "in")}));
        call(e, "sequencer.launch", {{"quantization", 0}, {"actions", {{{"nodeId", "v"}, {"patternId", "b"}}}}});
        CHECK(render(*e.renderer(), 5000)[0].back() > .2f);
        auto changed = note_bank();
        changed["patterns"][0]["notes"][0]["note"] = 43;
        edit(e, Json::array({{{"op", "node.data"}, {"id", "seq"}, {"data", changed}}}));
        CHECK(render(*e.renderer(), 128)[0].back() > .2f);
        CHECK(live_status(e).at("v").at("patternId") == "b");
        const auto before = e.document().json();
        auto& syllables = bank["patterns"][0]["syllables"];
        const auto duplicate = syllables[0];
        syllables.push_back(duplicate);
        call(e, "transaction", {{"operations", {{{"op", "node.data"}, {"id", "v"}, {"data", bank}}}}}, "test", false);
        CHECK(e.document().json() == before);
    });
}
} // namespace
