namespace {
Json note_bank() {
    return {{"patterns",
             {{{"id", "a"}, {"name", "A"}, {"length", 1}, {"notes", {pattern_note(0, .75, 60)}}},
              {{"id", "b"}, {"name", "B"}, {"length", 1}, {"notes", {pattern_note(0, .5, 67)}}}}},
            {"slots", {"a", "b"}},
            {"clips", Json::array()}};
}
void launch(Renderer& r, uint64_t source, const char* pattern, double quantum = 0, uint32_t mode = 1,
            bool loop = true, uint64_t batch = 1) {
    Event e;
    e.kind = EventKind::clip;
    e.source = source;
    e.key = stable_key(pattern);
    e.data = mode | (loop ? 0 : 4);
    e.origin = batch;
    CHECK(r.enqueue(e));
    e = {};
    e.kind = EventKind::clip_commit;
    e.origin = batch;
    e.value = float(quantum);
    CHECK(r.enqueue(e));
}
void sequencing_tests() {
    test("empty pattern banks keep silent MIDI and the automation idle width", [] {
        Engine e;
        const Json empty = {{"patterns", Json::array()}, {"slots", {nullptr}}, {"clips", Json::array()}};
        auto automation = empty;
        automation["idle"] = {.25, .75};
        edit(e, Json::array({node("seq", "sequencer", Json::object(), "root", note_bank()),
                             node("motion", "automation", Json::object(), "root", automation),
                             node("out", "midi.output"), node("audio", "audio.output"),
                             wire("midi", "seq", "out", "out", "in"), wire("cv", "motion", "out", "audio", "in")}));
        edit(e, Json::array({{{"op", "node.data"}, {"id", "seq"}, {"data", empty}}}));
        call(e, "transport", {{"action", "play"}});
        const auto audio = render(*e.renderer(), 256);
        CHECK(midi_events(*e.renderer()).empty());
        CHECK(audio[0][0] == .25f && audio[1][0] == .75f);
        const auto before = e.document().json();
        auto invalid = empty;
        invalid["slots"] = {"missing"};
        call(e, "transaction", {{"operations", {{{"op", "node.data"}, {"id", "seq"}, {"data", invalid}}}}}, "test", false);
        CHECK(e.document().json() == before);
        edit(e, Json::array({{{"op", "node.data"}, {"id", "seq"}, {"data", note_bank()}}}));
        CHECK(e.document().nodes.at("seq").data.at("patterns").size() == 2);
    });
    test("master MIDI through an input follows transforms and records into its wired sequencer", [] {
        Engine e;
        edit(e, Json::array({node("keys", "midi.input"),
            node("transpose", "midi.transpose", Json::object(), "root", {{"semitones", 12}}),
            node("seq", "sequencer", Json::object(), "root", note_bank()), node("out", "midi.output"),
            wire("a", "keys", "out", "transpose", "in"), wire("b", "transpose", "out", "seq", "in"), wire("c", "seq", "out", "out", "in")}));
        const auto before = e.document().json();
        const auto incarnation = std::to_string(e.document().nodes.at("keys").incarnation);
        auto control = [&](uint32_t data) {
            call(e, "midi.control", {{"nodeId", "keys"}, {"incarnation", incarnation}, {"events", {{{"data", data}}}}});
        };
        call(e, "sequencer.record", {{"action", "start"}, {"nodeId", "seq"}, {"stopLane", true}});
        render(*e.renderer(), 2400);
        control(0x91 | (60 << 8) | (83 << 16)); render(*e.renderer(), 2400);
        control(0x7f40b1); control(0x003c81); render(*e.renderer(), 2400);
        control(0x0040b1); control(0x4000e1); render(*e.renderer(), 2400);
        std::vector<Event> events;
        Event event;
        while (e.renderer()->poll_midi(event)) events.push_back(event);
        CHECK(events.size() == 5 && events[0].data == (0x91 | (72 << 8) | (83 << 16)));
        CHECK(events[2].data == (0x81 | (72 << 8)) && events[4].data == 0x4000e1);
        call(e, "sequencer.record", {{"action", "stop"}}); render(*e.renderer(), 1);
        const auto take = call(e, "sequencer.take").at("result");
        CHECK(take["notes"].size() == 1 && take["notes"][0]["note"] == 72);
        CHECK(take["notes"][0]["channel"] == 1 && take["notes"][0]["velocity"] == 83);
        CHECK(std::abs(take["notes"][0]["duration"].get<double>() - .2) < 1e-8);
        CHECK(e.document().json() == before);
    });
    test("master control MIDI auditions without wiring and records only performed notes", [] {
        Engine e;
        edit(e, Json::array({node("seq", "sequencer", Json::object(), "root", note_bank()),
                             node("out", "midi.output"), wire("out", "seq", "out", "out", "in")}));
        const auto incarnation = std::to_string(e.document().nodes.at("seq").incarnation);
        auto control = [&](uint32_t data, const std::string& session = "keys") {
            call(e, "midi.control", {{"nodeId", "seq"}, {"incarnation", incarnation}, {"events", {{{"data", data}}}}}, session);
        };
        const auto revision = e.document().revision;
        control(0x91 | (65 << 8) | (93 << 16));
        render(*e.renderer(), 2400);
        CHECK(midi_events(*e.renderer()).size() == 1);
        CHECK(!e.renderer()->playing() && e.document().revision == revision);
        control(0x81 | (65 << 8)); render(*e.renderer(), 1); midi_events(*e.renderer());
        call(e, "sequencer.record", {{"action", "start"}, {"nodeId", "seq"}, {"patternId", "a"}});
        render(*e.renderer(), 2400);
        control(0x92 | (67 << 8) | (87 << 16)); render(*e.renderer(), 2400);
        control(0xb2 | (64 << 8) | (127 << 16));
        control(0x82 | (67 << 8)); render(*e.renderer(), 2400);
        control(0xb2 | (64 << 8)); render(*e.renderer(), 2400);
        call(e, "sequencer.record", {{"action", "stop"}}); render(*e.renderer(), 1);
        const auto take = call(e, "sequencer.take").at("result");
        CHECK(take["notes"].size() == 1 && take["notes"][0]["note"] == 67);
        CHECK(take["notes"][0]["velocity"] == 87 && take["notes"][0]["channel"] == 2);
        CHECK(std::abs(take["notes"][0]["beat"].get<double>() - .1) < 1e-8);
        CHECK(std::abs(take["notes"][0]["duration"].get<double>() - .2) < 1e-8);
        CHECK(e.document().revision == revision);
        call(e, "midi.control", {{"nodeId", "seq"}, {"incarnation", "old"}, {"events", {{{"data", 0x643c90}}}}}, "keys", false);
        e.disconnect("keys"); render(*e.renderer(), 1);
    });
    test("pattern banks validate references and non-overlap and roundtrip MIDI capture routes", [] {
        auto data = note_bank();
        data["clips"] = {{{"id", "clip"},
                          {"pattern", "a"},
                          {"beat", 0},
                          {"length", 2},
                          {"offset", .25},
                          {"transpose", 12}}};
        auto d = sequence_document(data);
        d.apply(Json::array({node("keys", "midi.input"), wire("record", "keys", "out", "seq", "in")}),
                "test");
        const auto plan = compile(d), decoded = decode_plan(encode_plan(plan));
        CHECK(plan.sequences == decoded.sequences && encode_plan(plan) == encode_plan(decoded));
        CHECK(plan.sequences[0].patterns.size() == 2);
        CHECK(std::count_if(plan.routes.begin(), plan.routes.end(),
                            [](const auto& r) { return r.capture != 0; }) == 1);
        auto r = renderer(d);
        start(*r);
        render(*r, 48001);
        const auto events = midi_events(*r);
        CHECK(events.size() == 4 && events[0].frame == 18000 && ((events[0].data >> 8) & 127) == 72);
        for (const auto& bad :
             {Json{{"slots", {"missing"}}}, Json{{"patterns", {data["patterns"][0], data["patterns"][0]}}},
              Json{{"clips", {data["clips"][0], data["clips"][0]}}}}) {
            auto invalid = data;
            invalid.update(bad);
            bool rejected = false;
            try {
                (void)sequence_document(invalid);
            } catch (const Error&) {
                rejected = true;
            }
            CHECK(rejected);
        }
    });
    test("scene commits quantize all lanes together even when staging crosses callbacks", [] {
        auto d = sequence_document(note_bank());
        d.apply(Json::array({node("other", "sequencer", Json::object(), "root", note_bank()),
                             wire("other-out", "other", "out", "out", "in")}),
                "test");
        auto r = renderer(d);
        start(*r);
        render(*r, 5000);
        Event e;
        e.kind = EventKind::clip;
        e.source = source(d, "seq");
        e.key = stable_key("a");
        e.data = 1;
        e.origin = 7;
        CHECK(r->enqueue(e));
        render(*r, 3000);
        CHECK(midi_events(*r).empty());
        e.source = source(d, "other");
        e.key = stable_key("b");
        CHECK(r->enqueue(e));
        e = {};
        e.kind = EventKind::clip_commit;
        e.origin = 7;
        e.value = 1;
        CHECK(r->enqueue(e));
        render(*r, 16001);
        auto notes = midi_events(*r);
        CHECK(notes.size() == 2 && notes[0].frame == 24000 && notes[1].frame == 24000);
        CHECK(notes[0].data != notes[1].data);
        launch(*r, source(d, "seq"), "b");
        render(*r, 1);
        notes = midi_events(*r);
        CHECK(notes.size() == 2 && (notes[0].data & 0xf0) == 0x80 && ((notes[0].data >> 8) & 127) == 60);
        CHECK((notes[1].data & 0xf0) == 0x90 && ((notes[1].data >> 8) & 127) == 67);
        launch(*r, source(d, "seq"), "", 0, 2);
        render(*r, 1);
        notes = midi_events(*r);
        CHECK(notes.size() == 1 && (notes[0].data & 0xf0) == 0x80);
        render(*r, 24000);
        notes = midi_events(*r);
        CHECK(notes.size() == 2); // The other lane continues its own note-off and next cycle.
    });
    test("automation banks return from live one-shots to arrangement and explicit idle values", [] {
        const double length = 8.0 / 24000;
        Json data{
            {"patterns",
             {{{"id", "ramp"}, {"length", length}, {"points", {point(0, {0, 1}), point(length, {1, 0})}}}}},
            {"slots", {"ramp"}},
            {"idle", {-2, -3}},
            {"clips",
             {{{"id", "arr"}, {"pattern", "ramp"}, {"beat", 0}, {"length", length * 4}, {"loop", true}}}}};
        auto d = automation_document(data);
        auto spec = compile(d);
        CHECK(decode_plan(encode_plan(spec)).automation == spec.automation);
        auto r = renderer(d);
        CHECK(render(*r, 1)[0][0] == 0); // Stopped transport previews the arranged curve at beat zero.
        start(*r);
        render(*r, 2);
        launch(*r, source(d, "lane"), "ramp", 0, 1, false);
        auto audio = render(*r, 9);
        for (unsigned i = 0; i < 8; ++i)
            CHECK(std::abs(audio[0][i] - i / 8.0f) < 1e-5);
        CHECK(std::abs(audio[0][8] - .25f) < 1e-5); // Song beat advanced during the Live override.
        launch(*r, source(d, "lane"), "", 0, 2);
        CHECK(render(*r, 1)[1][0] == -3);
    });
    test("recorded live launches replace only performed intervals and replay exact note timing", [] {
        Engine e;
        auto data = note_bank();
        data["clips"] = {{{"id", "old"}, {"pattern", "a"}, {"beat", 0}, {"length", 4}}};
        edit(e, Json::array({node("seq", "sequencer", Json::object(), "root", data),
                             node("out", "midi.output"), wire("m", "seq", "out", "out", "in")}));
        call(e, "sequencer.record", {{"action", "start"}});
        call(e, "sequencer.launch",
             {{"quantization", 0}, {"actions", {{{"nodeId", "seq"}, {"patternId", "b"}}}}});
        render(*e.renderer(), 24000);
        const auto played = midi_events(*e.renderer());
        CHECK(played.size() == 2);
        call(e, "sequencer.launch",
             {{"quantization", 0}, {"actions", {{{"nodeId", "seq"}, {"action", "stop"}}}}});
        render(*e.renderer(), 24000);
        call(e, "transaction", {{"operations", Json::array({node("blocked", "constant")})}}, "test", false);
        call(e, "sequencer.record", {{"action", "stop"}});
        render(*e.renderer(), 1);
        const auto take = call(e, "sequencer.take").at("result");
        CHECK(take["state"] == "ready" && take["spans"].size() == 2 && take["incomplete"] == false);
        edit(e, take.at("operations"));
        const auto& recorded = e.document().nodes.at("seq").data;
        CHECK(recorded["patterns"].size() == 3 && recorded["clips"].size() == 2);
        auto replay = renderer(e.document());
        start(*replay);
        render(*replay, 48000);
        auto notes = midi_events(*replay);
        CHECK(notes.size() == played.size());
        for (size_t i = 0; i < notes.size(); ++i)
            CHECK(notes[i].frame == played[i].frame && notes[i].data == played[i].data);
        // Live pattern revisions are frozen in the recorded bank.
        CHECK(recorded["clips"][1]["pattern"] != "b");
    });
    test("sequencer MIDI input monitors once and records channels velocity sustain and held note endings",
         [] {
             Engine e;
             edit(e, Json::array({node("keys", "midi.input"),
                                  node("seq", "sequencer", Json::object(), "root", note_bank()),
                                  node("out", "midi.output"), wire("in", "keys", "out", "seq", "in"),
                                  wire("out", "seq", "out", "out", "in")}));
             call(e, "sequencer.record", {{"action", "start"}, {"nodeId", "seq"}});
             Event note;
             note.source = source(e.document(), "keys");
             note.data = 0x92 | (61 << 8) | (87 << 16);
             note.frame = 0;
             CHECK(e.renderer()->enqueue(note));
             note.data = 0xb2 | (64 << 8) | (127 << 16);
             note.frame = 2400;
             CHECK(e.renderer()->enqueue(note));
             note.data = 0x82 | (61 << 8);
             note.frame = 4800;
             CHECK(e.renderer()->enqueue(note));
             note.data = 0xb2 | (64 << 8);
             note.frame = 7200;
             CHECK(e.renderer()->enqueue(note));
             note.data = 0x91 | (65 << 8) | (120 << 16);
             note.frame = 8000;
             CHECK(e.renderer()->enqueue(note));
             render(*e.renderer(), 9600);
             const auto monitored = midi_events(*e.renderer());
             CHECK(monitored.size() == 3); // No duplicate MIDI thru path.
             call(e, "sequencer.record", {{"action", "stop"}});
             render(*e.renderer(), 1);
             const auto take = call(e, "sequencer.take").at("result");
             CHECK(take["notes"].size() == 2);
             CHECK(take["notes"][0]["channel"] == 2 && take["notes"][0]["velocity"] == 87);
             CHECK(std::abs(take["notes"][0]["duration"].get<double>() - .3) < 1e-8);
             CHECK(std::abs(take["notes"][1]["duration"].get<double>() - 1600.0 / 24000) < 1e-8);
             edit(e, take.at("operations"));
             const auto& bank = e.document().nodes.at("seq").data;
             CHECK(bank["patterns"].back()["length"] == 4 &&
                   bank["patterns"].back()["notes"] == take["notes"]);
             CHECK(bank["slots"].back() == bank["patterns"].back()["id"]);
         });
    test("fractional launch boundaries record the first note and panic retains an incomplete take", [] {
        Engine e;
        edit(e, Json::array({node("seq", "sequencer", Json::object(), "root", note_bank())}));
        call(e, "sequencer.record", {{"action", "start"}});
        render(*e.renderer(), 1);
        call(e, "sequencer.launch",
             {{"quantization", .123456}, {"actions", {{{"nodeId", "seq"}, {"patternId", "a"}}}}});
        render(*e.renderer(), 10000);
        call(e, "sequencer.record", {{"action", "stop"}});
        render(*e.renderer(), 1);
        auto take = call(e, "sequencer.take").at("result");
        CHECK(take["spans"].size() == 1 && take["spans"][0]["offset"] == 0);
        edit(e, take.at("operations"));
        CHECK(compile(e.document()).sequences[0].events.size() == 2);
        call(e, "sequencer.record", {{"action", "start"}});
        render(*e.renderer(), 1);
        e.renderer()->panic();
        render(*e.renderer(), 1);
        take = call(e, "sequencer.take").at("result");
        CHECK(take["state"] == "ready" && take["incomplete"] == true);
    });
    test("saving arrangement clips preserves an unchanged Live pattern and its held note", [] {
        auto d = sequence_document(note_bank());
        auto r = renderer(d);
        launch(*r, source(d, "seq"), "a");
        render(*r, 2400);
        CHECK(midi_events(*r).size() == 1);
        d.nodes.at("seq").data["clips"] = {{{"id", "saved"}, {"pattern", "b"}, {"beat", 0}, {"length", 4}}};
        r->submit(std::make_unique<PreparedPlan>(compile(d)));
        render(*r, 15601);
        const auto notes = midi_events(*r);
        CHECK(notes.size() == 1 && notes[0].frame == 18000 && (notes[0].data & 0xf0) == 0x80);
        CHECK(((notes[0].data >> 8) & 127) == 60);
    });
    test("pattern-bank presets advertise the matching node version and keep local references", [] {
        Engine e;
        edit(e, Json::array({node("group", "group"), node("seq", "sequencer", Json::object(), "group", note_bank())}));
        const auto preset = call(e, "preset.capture", {{"nodeId", "group"}, {"presetId", "patterns"}, {"title", "Patterns"}}).at("result").at("preset");
        CHECK(preset["requirements"]["nodeTypes"]["sequencer"] == 2);
        const std::string root = call(e, "preset.instantiate", {{"preset", preset}}).at("result").at("rootId");
        const auto copy = std::find_if(e.document().nodes.begin(), e.document().nodes.end(), [&](const auto& pair) { return pair.second.parent == root && pair.second.type == "sequencer"; });
        CHECK(copy != e.document().nodes.end() && copy->second.data == note_bank());
    });
}
} // namespace
