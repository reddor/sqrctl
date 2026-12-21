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
void live_graph(Engine& e) {
    auto bank = note_bank();
    bank["clips"] = {{{"id", "arr"}, {"pattern", "a"}, {"beat", 0}, {"length", 16}}};
    const Json motion = {{"patterns", {{{"id", "curve"}, {"length", 1}, {"points", {point(0, {.8})}}}}},
                         {"slots", {"curve"}}, {"clips", Json::array()}, {"idle", {.2}}};
    edit(e, Json::array({node("seq", "sequencer", Json::object(), "root", bank),
                         node("silent", "sequencer", Json::object(), "root", bank),
                         node("motion", "automation", Json::object(), "root", motion),
                         node("out", "midi.output"), node("audio", "audio.output"),
                         wire("seq-out", "seq", "out", "out", "in"),
                         wire("silent-out", "silent", "out", "out", "in"),
                         wire("cv", "motion", "out", "audio", "in")}));
    call(e, "sequencer.launch", {{"quantization", 0}, {"actions", {
        {{"nodeId", "seq"}, {"patternId", "b"}}, {{"nodeId", "silent"}, {"action", "stop"}},
        {{"nodeId", "motion"}, {"patternId", "curve"}}}}});
}
Json live_status(Engine& e) {
    e.service();
    return call(e, "status").at("result").at("sequencing").at("lanes");
}
void sequencing_tests() {
    test("recording waits for the bar, transitions the lane atomically and captures boundary MIDI", [] {
        Engine e;
        auto bank = note_bank();
        bank["patterns"][0]["length"] = 8;
        bank["patterns"][0]["notes"] = {pattern_note(0, 6, 60)};
        edit(e, Json::array({node("seq", "sequencer", Json::object(), "root", bank),
                             node("out", "midi.output"), wire("m", "seq", "out", "out", "in")}));
        call(e, "sequencer.launch", {{"quantization", 0}, {"actions", {{{"nodeId", "seq"}, {"patternId", "a"}}}}});
        render(*e.renderer(), 30000); midi_events(*e.renderer()); // Beat 1.25.
        // Enqueue this before the record command: capture must still be enabled
        // before MIDI at the boundary, regardless of event arrival order.
        Event note; note.kind = EventKind::control_midi; note.source = source(e.document(), "seq");
        note.frame = 96000; note.data = 0x90 | (65 << 8) | (93 << 16);
        CHECK(e.renderer()->enqueue(note));
        note.frame = 60000; note.data = 0x90 | (66 << 8) | (90 << 16); CHECK(e.renderer()->enqueue(note));
        note.frame = 60001; note.data = 0x80 | (66 << 8); CHECK(e.renderer()->enqueue(note));
        call(e, "sequencer.record", {{"action", "start"}, {"nodeId", "seq"}, {"stopLane", true}});
        render(*e.renderer(), 66000);
        CHECK(call(e, "sequencer.take").at("result").at("state") == "pending");
        CHECK(live_status(e)["seq"]["patternId"] == "a"); // Previous pattern plays through the wait.
        render(*e.renderer(), 1);
        const auto midi = midi_events(*e.renderer());
        const auto active = call(e, "sequencer.take").at("result");
        CHECK(active["state"] == "recording" && active["start"] == 4);
        CHECK(active["notes"].size() == 1 && active["notes"][0]["note"] == 65);
        CHECK(active["notes"][0]["beat"] == 0 && live_status(e)["seq"]["mode"] == 2);
        CHECK(std::any_of(midi.begin(), midi.end(), [](const auto& event) {
            return event.frame == 96000 && event.data == (0x80 | (60 << 8));
        }));
        call(e, "sequencer.record", {{"action", "stop"}}); render(*e.renderer(), 1);
        CHECK(call(e, "sequencer.take").at("result").at("state") == "ready");
    });
    test("downbeat grace captures short taps and held notes from routed and direct MIDI only once", [] {
        Engine e;
        edit(e, Json::array({node("keys", "midi.input"), node("seq", "sequencer", Json::object(), "root", note_bank()),
                             node("out", "midi.output"), wire("in", "keys", "out", "seq", "in"),
                             wire("m", "seq", "out", "out", "in")}));
        auto& r = *e.renderer();
        call(e, "transport", {{"action", "seek"}, {"beat", 3.5}});
        call(e, "sequencer.record", {{"action", "start"}, {"nodeId", "seq"}, {"stopLane", true}});
        auto send = [&](uint64_t frame, uint32_t data, bool direct = false) {
            Event event;
            event.kind = direct ? EventKind::control_midi : EventKind::midi;
            event.source = source(e.document(), direct ? "seq" : "keys");
            event.data = data;
            event.frame = frame;
            CHECK(r.enqueue(event));
        };
        send(1000, 0x643c90); send(2000, 0x003c80); // Too early.
        send(7200, 0x5a4092); send(8400, 0x004082); // Entire tap precedes beat 4.
        send(9600, 0x604391, true); send(14400, 0x004381, true);
        send(12000, 0x644590); send(15600, 0x004580);
        render(r, 12000);
        CHECK(midi_events(r).size() == 5);
        CHECK(call(e, "sequencer.take").at("result")["notes"].empty());
        render(r, 6000);
        const auto heard = midi_events(r);
        CHECK(heard.size() == 3 && heard[0].frame == 12000);
        call(e, "sequencer.record", {{"action", "stop"}});
        render(r, 1);
        const auto notes = call(e, "sequencer.take").at("result").at("notes");
        CHECK(notes.size() == 3 && notes[0]["note"] == 64 && notes[1]["note"] == 67 && notes[2]["note"] == 69);
        for (const auto& note : notes) CHECK(note["beat"] == 0);
        CHECK(notes[0]["channel"] == 2 && notes[0]["velocity"] == 90);
        CHECK(std::abs(notes[0]["duration"].get<double>() - .05) < 1e-8);
        CHECK(std::abs(notes[1]["duration"].get<double>() - .1) < 1e-8);
    });
    test("an immediate Live take catches an anticipated key only on the chosen lane and uses audio frames while stopped", [] {
        Engine e;
        edit(e, Json::array({node("seq", "sequencer", Json::object(), "root", note_bank()),
                             node("other", "sequencer", Json::object(), "root", note_bank())}));
        auto& r = *e.renderer();
        Event input;
        input.kind = EventKind::control_midi;
        input.source = source(e.document(), "seq");
        input.data = 0x603c90;
        CHECK(r.enqueue(input));
        render(r, 7200); // Same transport beat, but too long ago.
        input.source = source(e.document(), "other");
        CHECK(r.enqueue(input));
        input.source = source(e.document(), "seq");
        input.data = 0x604390;
        CHECK(r.enqueue(input));
        render(r, 2400);
        call(e, "sequencer.record", {{"action", "start"}, {"nodeId", "seq"}, {"stopLane", true}});
        render(r, 4800);
        input.data = 0x004380;
        CHECK(r.enqueue(input));
        render(r, 2400);
        call(e, "sequencer.record", {{"action", "stop"}});
        render(r, 1);
        const auto notes = call(e, "sequencer.take").at("result").at("notes");
        CHECK(notes.size() == 1 && notes[0]["note"] == 67 && notes[0]["beat"] == 0);
        CHECK(std::abs(notes[0]["duration"].get<double>() - .2) < 1e-8);
    });
    test("Arrange capture returns Live playback to the timeline and leaves an existing arrangement note ringing", [] {
        Engine e;
        auto bank = note_bank();
        bank["patterns"][0] = {{"id", "a"}, {"length", 8}, {"notes", {pattern_note(0, 6, 60)}}};
        bank["clips"] = {{{"id", "clip"}, {"pattern", "a"}, {"beat", 0}, {"length", 8}}};
        edit(e, Json::array({node("seq", "sequencer", Json::object(), "root", bank),
                             node("out", "midi.output"), wire("m", "seq", "out", "out", "in")}));
        auto& r = *e.renderer();
        call(e, "transport", {{"action", "play"}});
        render(r, 24000);
        CHECK(midi_events(r).size() == 1);
        call(e, "sequencer.record", {{"action", "start"}, {"nodeId", "seq"}, {"returnLane", true}});
        render(r, 120001);
        const auto released = midi_events(r);
        CHECK(released.size() == 1 && released[0].frame == 144000);
        call(e, "sequencer.record", {{"action", "stop"}});
        render(r, 1);
        CHECK(call(e, "sequencer.take").at("result")["notes"].empty());
        call(e, "sequencer.launch", {{"quantization", 0}, {"actions", {{{"nodeId", "seq"}, {"patternId", "b"}}}}});
        render(r, 1);
        CHECK(live_status(e)["seq"]["mode"] == 1);
        call(e, "sequencer.record", {{"action", "start"}, {"nodeId", "seq"}, {"returnLane", true}});
        render(r, 48000);
        CHECK(live_status(e)["seq"]["mode"] == 0);
    });
    test("Live replay hits the next sample on the bar even if saving finishes after the downbeat", [] {
        Engine e;
        edit(e, Json::array({node("seq", "sequencer", Json::object(), "root", note_bank()),
                             node("out", "midi.output"), wire("m", "seq", "out", "out", "in")}));
        auto& r = *e.renderer();
        call(e, "sequencer.record", {{"action", "start"}, {"nodeId", "seq"}, {"stopLane", true}});
        Event note;
        note.kind = EventKind::control_midi;
        note.source = source(e.document(), "seq");
        note.data = 0x5f4091;
        CHECK(r.enqueue(note));
        note.data = 0x004081;
        note.frame = 2400;
        CHECK(r.enqueue(note));
        render(r, 95999);
        call(e, "sequencer.record", {{"action", "stop"}, {"replay", true}});
        render(r, 1);
        const auto take = call(e, "sequencer.take").at("result");
        const auto queued = live_status(e)["seq"]["queued"];
        CHECK(queued["start"] == 4 && queued["patternId"] == take["id"]);
        render(r, 1200);
        const auto onset = midi_events(r);
        CHECK(onset.size() == 1 && onset[0].frame == 96000 && onset[0].data == 0x5f4091);
        edit(e, take.at("operations")); // Publish while that first note is held.
        render(r, 94801);
        const auto rest = midi_events(r);
        CHECK(rest.size() == 2 && rest[0].frame == 98400 && rest[0].data == 0x004081);
        CHECK(rest[1].frame == 192000 && rest[1].data == 0x5f4091);
        CHECK(live_status(e)["seq"]["start"] == 4);
    });
    test("record cancellation, stop, seek and panic clear a pending bar without capturing or launching", [] {
        for (const auto* action : {"cancel", "stop", "seek", "panic"}) {
            Engine e;
            edit(e, Json::array({node("seq", "sequencer", Json::object(), "root", note_bank())}));
            call(e, "transport", {{"action", "seek"}, {"beat", 3.875}}); render(*e.renderer(), 1);
            call(e, "sequencer.record", {{"action", "start"}, {"nodeId", "seq"}, {"patternId", "a"}});
            Event early;
            early.kind = EventKind::control_midi;
            early.source = source(e.document(), "seq");
            early.data = 0x643c90;
            CHECK(e.renderer()->enqueue(early));
            render(*e.renderer(), 1);
            CHECK(call(e, "sequencer.take").at("result").at("state") == "pending");
            if (std::string(action) == "cancel") call(e, "sequencer.record", {{"action", "stop"}});
            else call(e, "transport", {{"action", action}, {"beat", 0}});
            render(*e.renderer(), 1);
            const auto take = call(e, "sequencer.take").at("result");
            CHECK(take["state"] == "ready" && take["notes"].empty() && take["start"] == take["end"]);
            render(*e.renderer(), 100000);
            CHECK(call(e, "sequencer.take").at("result").at("state") == "ready");
            const auto state = live_status(e);
            CHECK(!state.contains("seq") || state["seq"]["mode"] != 1);
        }
    });
    test("default pattern launches and recording align even from a stopped mid-bar playhead", [] {
        for (const bool record : {false, true}) {
            Engine e;
            edit(e, Json::array({node("seq", "sequencer", Json::object(), "root", note_bank()),
                                 node("out", "midi.output"), wire("m", "seq", "out", "out", "in")}));
            call(e, "transport", {{"action", "seek"}, {"beat", 5.5}}); render(*e.renderer(), 1);
            if (record) call(e, "sequencer.record", {{"action", "start"}, {"nodeId", "seq"}, {"patternId", "a"}});
            else call(e, "sequencer.launch", {{"actions", {{{"nodeId", "seq"}, {"patternId", "a"}}}}});
            render(*e.renderer(), 60000);
            CHECK(midi_events(*e.renderer()).empty());
            render(*e.renderer(), 1);
            const auto notes = midi_events(*e.renderer());
            CHECK(notes.size() == 1 && notes[0].frame == 60001);
            CHECK(live_status(e)["seq"]["start"] == 8);
            if (record) CHECK(call(e, "sequencer.take").at("result").at("start") == 8);
        }
    });
    test("note edits preserve held notes and update future events without replacing the graph", [] {
        Engine e;
        auto bank = note_bank();
        bank["patterns"][0]["length"] = 64;
        bank["patterns"][0]["notes"] = {pattern_note(0, 2, 60), pattern_note(4, 1, 67)};
        edit(e, Json::array({node("seq", "sequencer", Json::object(), "root", bank),
                             node("out", "midi.output"), wire("m", "seq", "out", "out", "in")}));
        const auto graph = call(e, "plan").at("result");
        call(e, "sequencer.launch", {{"quantization", 0}, {"actions", {{{"nodeId", "seq"}, {"patternId", "a"}}}}});
        render(*e.renderer(), 6000);
        CHECK(midi_events(*e.renderer()).size() == 1);
        const auto status = live_status(e);
        bank["patterns"][0]["notes"][1]["beat"] = 3;
        edit(e, Json::array({{{"op", "node.data"}, {"id", "seq"}, {"data", bank}}}));
        CHECK(call(e, "plan").at("result") == graph); // The DSP plan was not rebuilt.
        render(*e.renderer(), 1);
        CHECK(e.renderer()->active_revision() == e.document().revision);
        CHECK(live_status(e) == status);
        CHECK(midi_events(*e.renderer()).empty()); // Sustained C stays held.
        render(*e.renderer(), 66000);
        const auto notes = midi_events(*e.renderer());
        CHECK(notes.size() == 2);
        CHECK(notes[0].frame == 48000 && (notes[0].data & 0xf0) == 0x80);
        CHECK(notes[1].frame == 72000 && ((notes[1].data >> 8) & 127) == 67);
        bank["patterns"][0]["notes"][1]["note"] = 69;
        edit(e, Json::array({{{"op", "node.data"}, {"id", "seq"}, {"data", bank}}}));
        render(*e.renderer(), 1);
        const auto released = midi_events(*e.renderer());
        CHECK(released.size() == 1 && (released[0].data & 0xf0) == 0x80 && ((released[0].data >> 8) & 127) == 67);
        CHECK(decode_plan(e.plan_bytes()).sequences == compile(e.document()).sequences);
    });
    test("sequence snapshots coalesce and wait for the matching graph without audio allocation", [] {
        auto d = sequence_document({{"length", 8}, {"notes", {pattern_note(0, 1, 60)}}});
        auto plan = compile(d);
        Renderer r;
        plan.revision = 1; r.submit(std::make_unique<PreparedPlan>(plan)); render(r, 1);
        plan.revision = 2; r.submit(std::make_unique<PreparedPlan>(plan)); render(r, 1);
        // A sequence snapshot can arrive while its graph is still pending.
        for (uint64_t revision : {4, 5}) {
            auto update = std::make_unique<SequenceUpdate>();
            update->revision = revision; update->barrier = 3; update->sequences = plan.sequences;
            r.submit_sequences(std::move(update));
        }
        render(r, 1); CHECK(r.active_revision() == 2);
        plan.revision = 3;
        r.submit(std::make_unique<PreparedPlan>(plan));
        render(r, 1); CHECK(r.active_revision() == 5);
        // An old update cannot overwrite a newer structural plan.
        auto stale = std::make_unique<SequenceUpdate>();
        stale->revision = 6; stale->barrier = 3; stale->sequences = plan.sequences;
        r.submit_sequences(std::move(stale));
        plan.revision = 7; r.submit(std::make_unique<PreparedPlan>(plan)); render(r, 1);
        CHECK(r.active_revision() == 7);
    });
    test("overflow notes survive shortening and only the active range plays in Live and Arrange", [] {
        Engine e;
        auto bank = note_bank();
        bank["patterns"][0]["notes"] = {pattern_note(.5, 1, 60), pattern_note(1, .25, 64), pattern_note(2, .5, 67)};
        bank["clips"] = {{{"id", "arr"}, {"pattern", "a"}, {"beat", 0}, {"length", 2}}};
        edit(e, Json::array({node("seq", "sequencer", Json::object(), "root", bank), node("out", "midi.output"), wire("m", "seq", "out", "out", "in")}));
        CHECK(e.document().nodes.at("seq").data == bank);
        const auto plan = compile(e.document());
        CHECK(plan.sequences[0].patterns[0].events.size() == 2);
        CHECK(plan.sequences[0].patterns[0].events[1].beat == 1);
        CHECK(decode_plan(encode_plan(plan)).sequences == plan.sequences);
        call(e, "transport", {{"action", "play"}});
        render(*e.renderer(), 48001);
        auto events = midi_events(*e.renderer());
        CHECK(events.size() == 4);
        CHECK(events[0].frame == 12000 && events[1].frame == 24000 && events[2].frame == 36000 && events[3].frame == 48000);
        for (const auto& event : events) CHECK(((event.data >> 8) & 127) == 60);
        call(e, "sequencer.launch", {{"quantization", 0}, {"actions", {{{"nodeId", "seq"}, {"patternId", "a"}}}}});
        render(*e.renderer(), 48000);
        events = midi_events(*e.renderer());
        CHECK(events.size() == 3);
        for (const auto& event : events) CHECK(((event.data >> 8) & 127) == 60);
        bank["patterns"][0]["length"] = 3;
        edit(e, Json::array({{{"op", "node.data"}, {"id", "seq"}, {"data", bank}}}));
        CHECK(e.document().nodes.at("seq").data["patterns"][0]["notes"].size() == 3);
        CHECK(compile(e.document()).sequences[0].patterns[0].events.size() == 6);
    });
    test("stopping and resuming preserves Live patterns, stopped lanes and queued scene boundaries", [] {
        Engine e;
        live_graph(e);
        CHECK(std::abs(render(*e.renderer(), 6000)[0][0] - .8f) < 1e-6);
        const auto played = midi_events(*e.renderer());
        CHECK(played.size() == 1 && ((played[0].data >> 8) & 127) == 67);
        call(e, "sequencer.launch", {{"quantization", 1}, {"actions", {{{"nodeId", "seq"}, {"patternId", "a"}}}}});
        render(*e.renderer(), 1);
        const auto before = live_status(e);
        CHECK(before["seq"]["queued"]["start"] == 1);
        call(e, "transport", {{"action", "stop"}});
        const auto beat = e.renderer()->beat();
        CHECK(std::abs(render(*e.renderer(), 1000)[0][0] - .8f) < 1e-6);
        CHECK(!e.renderer()->playing() && e.renderer()->beat() == beat);
        CHECK(live_status(e) == before);
        midi_events(*e.renderer()); // Transport releases device notes immediately.
        call(e, "transport", {{"action", "play"}});
        render(*e.renderer(), 17999);
        CHECK(midi_events(*e.renderer()).empty());
        CHECK(live_status(e)["seq"]["patternId"] == "b");
        render(*e.renderer(), 1);
        const auto notes = midi_events(*e.renderer());
        CHECK(notes.size() == 1 && ((notes[0].data >> 8) & 127) == 60);
        const auto after = live_status(e);
        CHECK(after["seq"]["patternId"] == "a" && !after["seq"].contains("queued"));
        CHECK(after["silent"]["mode"] == 2 && after["motion"]["patternId"] == "curve");
    });
    test("routing changes preserve Live selection, launch phase and pending actions", [] {
        Engine e;
        live_graph(e);
        render(*e.renderer(), 2400);
        midi_events(*e.renderer());
        call(e, "sequencer.launch", {{"quantization", 2}, {"actions", {{{"nodeId", "motion"}, {"action", "stop"}}}}});
        render(*e.renderer(), 1);
        const auto before = live_status(e);
        edit(e, Json::array({node("keys", "midi.input"), wire("keys-out", "keys", "out", "out", "in")}));
        CHECK(std::abs(render(*e.renderer(), 1)[0][0] - .8f) < 1e-6);
        CHECK(live_status(e) == before);
        midi_events(*e.renderer());
        render(*e.renderer(), 21600);
        const auto notes = midi_events(*e.renderer());
        CHECK(notes.size() == 1 && (notes[0].data & 0xf0) == 0x90 && ((notes[0].data >> 8) & 127) == 67);
        CHECK(notes[0].frame == 24000);
        call(e, "transport", {{"action", "stop"}});
        render(*e.renderer(), 1);
        edit(e, Json::array({{{"op", "node.delete"}, {"id", "keys"}}}));
        render(*e.renderer(), 1);
        CHECK(live_status(e) == before);
        call(e, "transport", {{"action", "play"}});
        const auto audio = render(*e.renderer(), 24000);
        CHECK(std::abs(audio[0].back() - .2f) < 1e-6);
        CHECK(live_status(e)["motion"]["mode"] == 2);
        call(e, "sequencer.launch", {{"quantization", 0}, {"actions", {{{"nodeId", "seq"}, {"action", "return"}}}}});
        render(*e.renderer(), 24000);
        const auto returned = midi_events(*e.renderer());
        CHECK(live_status(e)["seq"]["mode"] == 0);
        CHECK(std::any_of(returned.begin(), returned.end(), [](const auto& n) { return (n.data & 0xf0) == 0x90 && ((n.data >> 8) & 127) == 60; }));
    });
    test("editing a playing pattern keeps Live mode and deleting it stops instead of returning to Arrange", [] {
        Engine e;
        live_graph(e);
        render(*e.renderer(), 2400);
        midi_events(*e.renderer());
        const auto before = live_status(e);
        auto bank = e.document().nodes.at("seq").data;
        bank["patterns"][1]["notes"][0]["note"] = 72;
        auto motion = e.document().nodes.at("motion").data;
        motion["patterns"][0]["points"][0]["values"] = {.6};
        edit(e, Json::array({{{"op", "node.data"}, {"id", "seq"}, {"data", bank}},
                             {{"op", "node.data"}, {"id", "motion"}, {"data", motion}}}));
        CHECK(std::abs(render(*e.renderer(), 21601)[0][0] - .6f) < 1e-6);
        const auto notes = midi_events(*e.renderer());
        CHECK(live_status(e) == before);
        CHECK(notes.size() == 2 && (notes[0].data & 0xf0) == 0x80 && ((notes[0].data >> 8) & 127) == 67);
        CHECK((notes[1].data & 0xf0) == 0x90 && ((notes[1].data >> 8) & 127) == 72 && notes[1].frame == 24000);
        call(e, "sequencer.launch", {{"quantization", 2}, {"actions", {{{"nodeId", "seq"}, {"patternId", "b"}}}}});
        render(*e.renderer(), 1);
        bank["patterns"].erase(1); bank["slots"][1] = nullptr;
        edit(e, Json::array({{{"op", "node.data"}, {"id", "seq"}, {"data", bank}}}));
        render(*e.renderer(), 1);
        auto status = live_status(e);
        CHECK(status["seq"]["mode"] == 2 && status["seq"]["queued"]["mode"] == 2);
        midi_events(*e.renderer());
        render(*e.renderer(), 48000);
        CHECK(midi_events(*e.renderer()).empty());
        CHECK(live_status(e)["seq"]["mode"] == 2);
    });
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
        call(e, "sequencer.record", {{"action", "start"}, {"quantization", 0}, {"nodeId", "seq"}, {"stopLane", true}});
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
        call(e, "sequencer.record", {{"action", "start"}, {"quantization", 0}, {"nodeId", "seq"}, {"patternId", "a"}});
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
        call(e, "sequencer.record", {{"action", "start"}, {"quantization", 0}});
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
             call(e, "sequencer.record", {{"action", "start"}, {"quantization", 0}, {"nodeId", "seq"}});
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
        call(e, "sequencer.record", {{"action", "start"}, {"quantization", 0}});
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
        call(e, "sequencer.record", {{"action", "start"}, {"quantization", 0}});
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
