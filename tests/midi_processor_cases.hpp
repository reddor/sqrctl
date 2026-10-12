namespace {
void send_midi(Renderer& r, const Document& d, const char* id, uint32_t data, uint64_t frame = 0, uint64_t origin = 0) {
    Event event;
    event.source = source(d, id); event.data = data; event.frame = frame; event.origin = origin;
    CHECK(r.enqueue(event));
}
uint32_t message(uint32_t status, uint32_t note, uint32_t value = 0) { return status | (note << 8) | (value << 16); }
Document midi_processor_document(const char* type, Json data = Json::object(), Json parameters = Json::object()) {
    return document(Json::array({node("keys", "midi.input"), node("processor", type, parameters, "root", data),
        node("out", "midi.output"), wire("input", "keys", "out", "processor", "in"), wire("output", "processor", "out", "out", "in")}));
}
void midi_processor_tests() {
    test("instrument pitch bend ranges preserve wheel position through live edits and plan roundtrips", [] {
        auto d = document(Json::array({node("keys", "midi.input"), node("synth", "instrument"),
            node("note", "note", Json::object(), "synth"),
            node("send", "group.output", Json::object(), "synth", {{"port", "audio"}}),
            node("out", "audio.output"), wire("a", "keys", "out", "synth", "midi"),
            wire("b", "note", "pitch", "send", "in"), wire("c", "synth", "audio", "out", "in")}));
        CHECK(compile(d).instruments[0].pitch_bend_range == 2);
        for (float range : {0.f, 2.f, 2.5f, 12.f, 96.f}) {
            d.nodes.at("synth").data["pitchBendRange"] = range;
            auto plan = decode_plan(encode_plan(compile(d)));
            CHECK(plan.instruments[0].pitch_bend_range == range);
            auto r = std::make_unique<Renderer>();
            r->submit(std::make_unique<PreparedPlan>(plan));
            send_midi(*r, d, "keys", message(0xe0, 0, 0));
            send_midi(*r, d, "keys", message(0x90, 69, 100));
            CHECK(std::abs(render(*r, 1, 1)[0][0] - 440 * std::exp2(-range / 12)) < .001f);
            send_midi(*r, d, "keys", message(0xe0, 127, 127));
            const float expected = 440 * std::exp2(range * (8191.f / 8192) / 12);
            CHECK(std::abs(render(*r, 1, 1)[0][0] - expected) <= expected * 1e-6f);
            send_midi(*r, d, "keys", message(0xe0, 0, 64));
            CHECK(render(*r, 1, 1)[0][0] == 440);
        }
        for (uint64_t origin : {0ull, 123ull}) {
            d.nodes.at("synth").data["pitchBendRange"] = 0;
            auto r = renderer(d);
            send_midi(*r, d, "keys", message(0x90, 69, 100), 0, origin);
            send_midi(*r, d, "keys", message(0xe0, 0, 32), 0, origin);
            CHECK(render(*r, 1, 1)[0][0] == 440);
            for (float range : {12.f, 0.f, 24.f}) {
                d.nodes.at("synth").data["pitchBendRange"] = range;
                ++d.revision;
                r->submit(std::make_unique<PreparedPlan>(compile(d)));
                CHECK(std::abs(render(*r, 1, 1)[0][0] - 440 * std::exp2(-range / 24)) < .001f);
                r->collect();
            }
        }
        for (float range : {-1.f, 96.01f, std::numeric_limits<float>::infinity()}) {
            d.nodes.at("synth").data["pitchBendRange"] = range;
            bool rejected = false;
            try { d.validate(); } catch (...) { rejected = true; }
            CHECK(rejected);
            PlanSpec plan; plan.instruments.emplace_back().pitch_bend_range = range;
            rejected = false;
            try { PreparedPlan invalid(plan); } catch (...) { rejected = true; }
            CHECK(rejected);
        }
    });
    test("older instrument plans default to a two-semitone bend range", [] {
        PlanSpec plan;
        plan.instruments.emplace_back().key = 1;
        auto bytes = encode_plan(plan);
        bytes.resize(bytes.size() - 4); // Before v13 there was no wavetable bank table.
        // Empty root: header (32), op/output counts (8), instrument count (4), key/voices (12).
        bytes.erase(bytes.begin() + 56, bytes.begin() + 60);
        bytes[4] = 10;
        CHECK(decode_plan(bytes).instruments[0].pitch_bend_range == 2);
        bytes[4] = 9;
        bytes.resize(bytes.size() - 4); // v9 has no MIDI processor table.
        CHECK(decode_plan(bytes).instruments[0].pitch_bend_range == 2);
    });
    test("MIDI routes through nested group and instrument interfaces with transforms in order", [] {
        auto d = document(Json::array({node("keys", "midi.input"), node("group", "group"), node("nested", "group", Json::object(), "group"),
            node("in", "group.input", Json::object(), "group", {{"port", "in"}, {"kind", "midi"}}),
            node("out", "group.output", Json::object(), "group", {{"port", "out"}, {"kind", "midi"}}),
            node("ni", "group.input", Json::object(), "nested", {{"port", "in"}, {"kind", "midi"}}),
            node("no", "group.output", Json::object(), "nested", {{"port", "out"}, {"kind", "midi"}}),
            node("transpose", "midi.transpose", Json::object(), "nested", {{"semitones", 12}}), node("device", "midi.output"),
            wire("a", "keys", "out", "group", "in"), wire("b", "in", "out", "nested", "in"),
            wire("c", "ni", "out", "transpose", "in"), wire("d", "transpose", "out", "no", "in"),
            wire("e", "nested", "out", "out", "in"), wire("f", "group", "out", "device", "in")}));
        for (const auto* type : {"group", "instrument"}) {
            d.nodes.at("group").type = type;
            const auto plan = compile(d);
            CHECK(encode_plan(decode_plan(encode_plan(plan))) == encode_plan(plan));
            auto r = renderer(d);
            send_midi(*r, d, "keys", message(0x93, 60, 100));
            send_midi(*r, d, "keys", message(0x83, 60), 7);
            render(*r, 9);
            const auto events = midi_events(*r);
            CHECK(events.size() == 2 && events[0].data == message(0x93, 72, 100) && events[1].data == message(0x83, 72));
            CHECK(events[1].frame == 7);
        }
    });
    test("chordizer preserves overlapping note ownership and releases on disconnect", [] {
        auto d = midi_processor_document("midi.chord", {{"intervals", {0, 4, 7}}});
        auto r = renderer(d);
        send_midi(*r, d, "keys", message(0x92, 60, 90));
        send_midi(*r, d, "keys", message(0x92, 64, 100));
        send_midi(*r, d, "keys", message(0x82, 60), 1);
        render(*r, 2);
        auto events = midi_events(*r);
        CHECK(events.size() == 9);
        CHECK(events[0].data == message(0x92, 60, 90) && events[1].data == message(0x92, 64, 90));
        CHECK(events[1].key != events[3].key && events[7].key == events[1].key);
        Event offline; offline.kind = EventKind::source_offline; offline.source = source(d, "keys");
        CHECK(r->enqueue(offline)); render(*r, 1);
        events = midi_events(*r);
        CHECK(events.size() == 3);
        CHECK(events[0].data == message(0x82, 64) && events[2].data == message(0x82, 71));
        send_midi(*r, d, "keys", message(0xb2, 1, 99)); render(*r, 1);
        Event out;
        CHECK(r->poll_midi(out) && out.data == message(0xb2, 1, 99));
        CHECK(!r->poll_midi(out));
        send_midi(*r, d, "keys", message(0x92, 126, 100));
        send_midi(*r, d, "keys", message(0x92, 126, 0)); render(*r, 1);
        events = midi_events(*r);
        CHECK(events.size() == 2 && ((events[0].data >> 8) & 127) == 126 && ((events[1].data >> 16) & 127) == 0);
    });
    test("MIDI to float converts controllers bend pressure and last-held notes without smoothing", [] {
        auto d = document(Json::array({node("keys", "midi.input"), node("value", "midi.to_float", Json::object(), "root", {{"channel", 2}}),
            node("out", "audio.output"), wire("a", "keys", "out", "value", "in"), wire("b", "value", "out", "out", "in")}));
        auto r = renderer(d);
        send_midi(*r, d, "keys", message(0xb1, 1, 127));
        CHECK(render(*r, 1, 1)[0][0] == 0);
        send_midi(*r, d, "keys", message(0xb2, 1, 64));
        const auto control = render(*r, 64, 1)[0];
        CHECK(std::all_of(control.begin(), control.end(), [](float value) { return value == 64.0f / 127; }));
        for (const auto* mode : {"note", "velocity", "gate", "pitchbend", "pressure"}) {
            d.nodes.at("value").data["mode"] = mode;
            r = renderer(d);
            if (std::string(mode) == "pitchbend") {
                send_midi(*r, d, "keys", message(0xe2, 0, 0)); CHECK(render(*r, 1, 1)[0][0] == -1);
                send_midi(*r, d, "keys", message(0xe2, 0, 64)); CHECK(render(*r, 1, 1)[0][0] == 0);
                send_midi(*r, d, "keys", message(0xe2, 127, 127)); CHECK(render(*r, 1, 1)[0][0] == 1);
            } else if (std::string(mode) == "pressure") {
                send_midi(*r, d, "keys", message(0xd2, 127)); CHECK(render(*r, 1, 1)[0][0] == 1);
            } else {
                send_midi(*r, d, "keys", message(0x92, 60, 64));
                send_midi(*r, d, "keys", message(0x92, 67, 100));
                const float expected = std::string(mode) == "note" ? 67 : std::string(mode) == "velocity" ? 100.0f / 127 : 1;
                CHECK(render(*r, 1, 1)[0][0] == expected);
                send_midi(*r, d, "keys", message(0x82, 67));
                CHECK(render(*r, 1, 1)[0][0] == (std::string(mode) == "note" ? 60 : std::string(mode) == "velocity" ? 64.0f / 127 : 1));
                send_midi(*r, d, "keys", message(0x92, 60, 0));
                CHECK(render(*r, 1, 1)[0][0] == (std::string(mode) == "note" ? 60 : 0));
            }
        }
    });
    test("signal note generator handles pitch changes falling gates transport and plan roundtrip", [] {
        auto d = document(Json::array({node("note", "midi.note", {{"gate", {1}}, {"note", {60}}, {"velocity", {99}}}, "root", {{"channel", 3}, {"immutable", true}}),
            node("out", "midi.output"), wire("a", "note", "out", "out", "in")}));
        auto plan = compile(d);
        CHECK(decode_plan(encode_plan(plan)).midi_processors == plan.midi_processors);
        auto r = std::make_unique<Renderer>(); r->submit(std::make_unique<PreparedPlan>(decode_plan(encode_plan(plan))));
        render(*r, 16); CHECK(midi_events(*r).empty());
        start(*r); render(*r, 4);
        auto events = midi_events(*r);
        CHECK(events.size() == 1 && events[0].data == message(0x93, 60, 99) && events[0].frame == 17);
        Event stop; stop.kind = EventKind::stop; CHECK(r->enqueue(stop)); render(*r, 100);
        events = midi_events(*r);
        CHECK(events.size() == 1 && events[0].data == message(0x83, 60));
        start(*r); render(*r, 2); CHECK(midi_events(*r).size() == 1);
        d.nodes.at("note").parameters["note"] = {64}; d.revision++;
        r->submit(std::make_unique<PreparedPlan>(compile(d))); render(*r, 2);
        events = midi_events(*r);
        CHECK(events.size() == 2 && events[0].data == message(0x83, 60) && events[1].data == message(0x93, 64, 99));
        d.nodes.at("note").parameters["gate"] = {0}; d.revision++;
        r->collect(); r->submit(std::make_unique<PreparedPlan>(compile(d))); render(*r, 100);
        events = midi_events(*r);
        CHECK(events.size() == 1 && events[0].data == message(0x83, 64));
    });
    test("arpeggiator orders chords sample accurately and sustains until pedal release", [] {
        for (const auto* direction : {"up", "down", "updown"}) {
            auto d = midi_processor_document("midi.arpeggiator", {{"direction", direction}}, {{"rate", {.25}}, {"gate", {.5}}});
            auto r = renderer(d);
            start(*r);
            for (uint32_t note : {67, 60, 64}) send_midi(*r, d, "keys", message(0x91, note, 100));
            render(*r, 24002);
            const auto events = midi_events(*r);
            CHECK(events.size() == 9);
            const std::vector<uint32_t> notes = std::string(direction) == "up" ? std::vector<uint32_t>{60,64,67,60,64} :
                std::string(direction) == "down" ? std::vector<uint32_t>{67,64,60,67,64} : std::vector<uint32_t>{60,64,67,64,60};
            for (size_t i = 0; i < events.size(); ++i) {
                CHECK(events[i].frame == i * 3000 + 1);
                CHECK(((events[i].data >> 8) & 127) == notes[i / 2]);
            }
            send_midi(*r, d, "keys", message(0xb1, 64, 127));
            for (uint32_t note : {67, 60, 64}) send_midi(*r, d, "keys", message(0x81, note));
            render(*r, 6000); CHECK(midi_events(*r).size() == 2);
            send_midi(*r, d, "keys", message(0xb1, 64)); render(*r, 24000);
            const auto released = midi_events(*r);
            CHECK(released.size() == 1 && (released[0].data & 0xf0) == 0x80);
        }
    });
    test("MIDI generators follow signal automation and callback subdivision identically", [] {
        auto d = document(Json::array({node("gate", "automation", Json::object(), "root", lane_data(1, {point(0, {0}), point(.25, {1}), point(.5, {0})}, false, "hold")),
            node("note", "midi.note"), node("out", "midi.output"), wire("g", "gate", "out", "note", "gate"), wire("o", "note", "out", "out", "in")}));
        for (uint32_t quantum : {1, 32}) {
            auto r = std::make_unique<Renderer>(true, quantum);
            r->submit(std::make_unique<PreparedPlan>(compile(d)));
            start(*r); render(*r, 24000);
            const auto events = midi_events(*r);
            CHECK(events.size() == 2 && events[0].frame == 6001 && events[1].frame == 12001);
        }
    });
    test("panic silences a high generator gate until it falls or transport restarts", [] {
        auto d = document(Json::array({node("note", "midi.note", {{"gate", {1}}}), node("out", "midi.output"), wire("o", "note", "out", "out", "in")}));
        auto r = renderer(d); start(*r); render(*r, 2); CHECK(midi_events(*r).size() == 1);
        Event panic; panic.kind = EventKind::panic; CHECK(r->enqueue(panic)); render(*r, 512);
        const auto events = midi_events(*r);
        CHECK(events.size() == 1 && (events[0].data & 0xf0) == 0x80);
        render(*r, 512); CHECK(midi_events(*r).empty());
        Event stop; stop.kind = EventKind::stop; CHECK(r->enqueue(stop)); render(*r, 1);
        start(*r); render(*r, 2); CHECK(midi_events(*r).size() == 1);
    });
    test("chained generators are independent of node identity order and discard old queued notes on rewiring", [] {
        for (const auto* id : {"a-note", "z-note"}) {
            auto d = midi_processor_document("midi.arpeggiator");
            d.apply(Json::array({node(id, "midi.note", {{"gate", {1}}}), wire("generated", id, "out", "processor", "in")}), "test");
            auto r = renderer(d); start(*r); render(*r, 2);
            CHECK(midi_events(*r).empty()); // The arp's event is due at frame 2, outside this callback.
            render(*r, 1);
            const auto events = midi_events(*r);
            CHECK(events.size() == 1 && events[0].frame == 2);
            r = renderer(d); start(*r); render(*r, 1); // The source note is queued for the next callback.
            d.edges.erase("generated"); d.revision++;
            r->submit(std::make_unique<PreparedPlan>(compile(d))); render(*r, 16);
            const auto after = midi_events(*r);
            CHECK(std::none_of(after.begin(), after.end(), [](const auto& event) { return (event.data & 0xf0) == 0x90; }));
        }
    });
    test("device disconnect clears sustain downstream of a chordizer", [] {
        auto d = document(instrument());
        d.edges.erase("a");
        d.apply(Json::array({node("chord", "midi.chord"), wire("keys-chord", "keyboard", "out", "chord", "in"), wire("chord-synth", "chord", "out", "synth", "midi")}), "test");
        auto r = renderer(d);
        send_midi(*r, d, "keyboard", message(0x90, 60, 100));
        send_midi(*r, d, "keyboard", message(0xb0, 64, 127), 1);
        send_midi(*r, d, "keyboard", message(0x80, 60), 2);
        const auto held = render(*r, 512, 1)[0];
        CHECK(std::any_of(held.begin() + 256, held.end(), [](float value) { return std::abs(value) > .001; }));
        Event offline; offline.kind = EventKind::source_offline; offline.source = source(d, "keyboard"); CHECK(r->enqueue(offline));
        const auto silent = render(*r, 512, 1)[0];
        CHECK(std::all_of(silent.begin(), silent.end(), [](float value) { return value == 0; }));
    });
    test("disconnect cancels an arpeggiator note queued for the next sample", [] {
        auto d = midi_processor_document("midi.arpeggiator");
        auto r = renderer(d); start(*r);
        send_midi(*r, d, "keys", message(0x90, 60, 100)); render(*r, 1);
        CHECK(midi_events(*r).empty());
        Event offline; offline.kind = EventKind::source_offline; offline.source = source(d, "keys"); CHECK(r->enqueue(offline));
        render(*r, 256);
        const auto events = midi_events(*r);
        CHECK(std::none_of(events.begin(), events.end(), [](const auto& event) { return (event.data & 0xf0) == 0x90; }));
    });
    test("MIDI processors reject malformed configuration and cyclic plans", [] {
        for (const auto& data : {Json{{"intervals", Json::array()}}, Json{{"intervals", {0, 0}}}, Json{{"intervals", {0, 128}}}, Json{{"intervals", {0, 3.5}}}}) {
            bool rejected = false;
            try { (void)midi_processor_document("midi.chord", data); } catch (const Error&) { rejected = true; }
            CHECK(rejected);
        }
        auto plan = compile(midi_processor_document("midi.chord"));
        std::find_if(plan.routes.begin(), plan.routes.end(), [](const auto& route) { return route.processor >= 0; })->source = plan.midi_processors[0].source;
        bool rejected = false;
        try { PreparedPlan prepared(plan); } catch (const std::runtime_error&) { rejected = true; }
        CHECK(rejected);
        plan = compile(midi_processor_document("midi.arpeggiator"));
        plan.midi_processors[0].inputs[0] = 99999;
        rejected = false;
        try { PreparedPlan prepared(decode_plan(encode_plan(plan))); } catch (const std::runtime_error&) { rejected = true; }
        CHECK(rejected);
    });
    test("stopped arrangement automation evaluates offsets loops holds and gaps at the playhead", [] {
        Json data = {{"patterns", {{{"id", "curve"}, {"length", 2}, {"points", {point(0, {0, 2}), point(2, {2, 0})}}}}},
            {"slots", {"curve"}}, {"idle", {-1, -2}},
            {"clips", {{{"id", "clip"}, {"pattern", "curve"}, {"beat", 4}, {"length", 4}, {"offset", .5}, {"loop", true}}}}};
        auto d = automation_document(data);
        auto r = renderer(d);
        for (float beat : {0.0f, 4.0f, 4.5f, 6.0f, 8.0f}) {
            Event seek; seek.kind = EventKind::seek; seek.value = beat; CHECK(r->enqueue(seek));
            const auto output = render(*r, 512);
            const float value = beat < 4 || beat >= 8 ? -1 : std::fmod(beat - 4 + .5f, 2.0f);
            for (size_t i = 0; i < output[0].size(); ++i) {
                CHECK(output[0][i] == value);
                CHECK(output[1][i] == (value < 0 ? -2 : 2 - value));
            }
        }
        d.nodes.at("lane").data["patterns"][0]["interpolation"] = "hold";
        r = renderer(d);
        Event seek; seek.kind = EventKind::seek; seek.value = 5; CHECK(r->enqueue(seek));
        CHECK(render(*r, 32)[0].back() == 0);
    });
}
} // namespace
