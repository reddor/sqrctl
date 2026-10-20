namespace {
void follower_tests() {
    test("browser followers receive note-only payloads for pattern edits and full plans for wiring", [] {
        Engine server({48000, false, false}), follower({48000, false, true});
        auto data = Json{{"length", 64}, {"notes", {pattern_note(0, 8, 60)}}};
        edit(server, Json::array({node("seq", "sequencer", Json::object(), "root", data)}));
        follower.connect_upstream(); pump(server, follower);
        const auto graph_revision = follower.document().revision;
        Json message;
        while (follower.poll("@runtime", message)) {}
        while (server.poll("@runtime", message)) {}
        data["notes"][0]["beat"] = 4;
        edit(server, Json::array({{{"op", "node.data"}, {"id", "seq"}, {"data", data}}}));
        pump(server, follower);
        for (auto* engine : {&server, &follower}) {
            CHECK(engine->poll("@runtime", message));
            CHECK(message.at("event") == "runtime.sequences");
            CHECK(message.at("barrier") == std::to_string(graph_revision));
            CHECK(!engine->poll("@runtime", message));
            const auto payload = decode_plan(engine->sequence_bytes());
            CHECK(payload.root.ops.empty() && payload.instruments.empty() && payload.samples.empty());
            CHECK(payload.sequences == compile(engine->document()).sequences);
            CHECK(payload.revision == engine->document().revision);
        }
        edit(server, Json::array({node("out", "midi.output"), wire("m", "seq", "out", "out", "in")}));
        pump(server, follower);
        CHECK(follower.poll("@runtime", message) && message.at("event") == "runtime.plan");
    });
    test("master is permanent and BPM uses an ordinary signal input", [] {
        Engine engine;
        CHECK(engine.document().nodes.at("master").type == "master");
        CHECK(!engine.document().json().contains("transport"));
        const auto original = engine.document().json();
        for (const auto& operation : Json::array({node("another-master", "master"),
                 {{"op", "node.delete"}, {"id", "master"}},
                 {{"op", "node.move"}, {"id", "master"}, {"parent", "root"}},
                 {{"op", "parameter.set"}, {"nodeId", "master"}, {"portId", "bpm"}, {"values", {0}}},
                 {{"op", "parameter.set"}, {"nodeId", "master"}, {"portId", "bpm"}, {"values", {120, 121}}}})) {
            call(engine, "transaction", {{"operations", Json::array({operation})}}, "test", false);
            CHECK(engine.document().json() == original);
        }
        auto missing = original;
        missing["nodes"].erase(missing["nodes"].begin()); // master sorts before root
        call(engine, "document.load", {{"document", missing}}, "test", false);
        edit(engine, Json::array({node("signal", "constant", {{"value", {.25, -.5}}}),
             wire("audio", "signal", "out", "master", "audio")}));
        const auto audio = render(*engine.renderer(), 32);
        CHECK(audio[0][31] == .25f && audio[1][31] == -.5f);

        auto d = sequence_document({{"length", 2}, {"loop", false}, {"notes", {pattern_note(0, 1, 60)}}});
        d.apply(Json::array({node("tempo", "constant", {{"value", {60}}}), wire("bpm", "tempo", "out", "master", "bpm")}), "test");
        auto spec = decode_plan(encode_plan(compile(d)));
        CHECK(spec.bpm >= 0);
        auto r = std::make_unique<Renderer>();
        r->submit(std::make_unique<PreparedPlan>(spec));
        render(*r, 32, 0); // Evaluate the wired BPM before starting the clock.
        start(*r);
        render(*r, 48001, 0);
        const auto notes = midi_events(*r);
        CHECK(notes.size() == 2 && notes[1].frame - notes[0].frame == 48000);
        CHECK(d.nodes.at("master").parameters.empty()); // Wire does not overwrite its default.
    });
    test("followers render MIDI and transport locally while relaying shared edits", [] {
        Engine server({48000, false, false}), follower({48000, true, true});
        edit(server, instrument());
        follower.connect_upstream(); pump(server, follower);
        follower.submit("alice", request("device.register", {{"nodeId", "keyboard"}, {"deviceKey", "keys"}, {"direction", "input"}}));
        pump(server, follower);
        Json message;
        while (server.poll("@runtime", message)) {}
        const auto snapshot = server.document().json();
        call(follower, "midi.send", {{"nodeId", "keyboard"}, {"sequence", "1"}, {"events", {{{"data", 0x644590}}}}}, "alice");
        CHECK(!follower.poll_upstream(message));
        const auto audio = render(*follower.renderer(), 512, 1)[0];
        CHECK(std::any_of(audio.begin(), audio.end(), [](float x) { return std::abs(x) > .01f; }));
        for (const auto* action : {"play", "stop", "panic"}) call(follower, "transport", {{"action", action}}, "alice");
        call(follower, "transport", {{"action", "seek"}, {"beat", 2}}, "alice");
        call(follower, "parameter.schedule", {{"nodeId", "master"}, {"portId", "bpm"}, {"values", {99}}, {"frame", "1024"}}, "alice");
        CHECK(!follower.poll_upstream(message));
        CHECK(!server.poll("@runtime", message));
        CHECK(server.document().json() == snapshot);
        const auto before = follower.plan_bytes();
        follower.submit("alice", request("transaction", {{"operations", Json::array({{{"op", "parameter.set"}, {"nodeId", "master"}, {"portId", "bpm"}, {"values", {137}}}})}}));
        pump(server, follower);
        CHECK(server.document().json() == follower.document().json());
        CHECK(server.document().nodes.at("master").parameters.at("bpm")[0] == 137);
        CHECK(before != follower.plan_bytes());
        follower.connect_upstream(); pump(server, follower);
        call(follower, "midi.send", {{"nodeId", "keyboard"}, {"sequence", "2"}, {"events", {{{"data", 0x004580}}}}}, "alice");
        CHECK(!follower.poll_upstream(message)); // Resnapshot keeps local endpoint bindings.
        follower.disconnect_upstream();
        CHECK(call(follower, "transport", {{"action", "play"}}, "alice", false).at("error").at("code") == "offline");
    });
    test("external follower prepares plans and forwards parameter updates without replacing them", [] {
        Engine server({48000, false, false}), follower({48000, false, true});
        edit(server, basic());
        follower.connect_upstream(); pump(server, follower);
        Json message;
        bool prepared = false;
        while (follower.poll("@runtime", message)) prepared |= message.value("event", "") == "runtime.plan";
        CHECK(prepared && !follower.plan_bytes().empty());
        edit(server, Json::array({{{"op", "parameter.set"}, {"nodeId", "master"}, {"portId", "bpm"}, {"values", {150}}}}));
        pump(server, follower);
        CHECK(follower.poll("@runtime", message));
        CHECK(message.at("event") == "runtime.event");
        CHECK(message.at("data").at("kind") == uint32_t(EventKind::parameter));
        CHECK(!follower.poll("@runtime", message));
    });
    test("follower MIDI outputs are delivered only to its locally registered endpoints", [] {
        Engine server({48000, false, false}), follower({48000, true, true});
        edit(server, Json::array({node("keys", "midi.input"), node("speaker", "midi.output"), wire("m", "keys", "out", "speaker", "in")}));
        follower.connect_upstream(); pump(server, follower);
        for (const auto& direction : {"input", "output"}) {
            follower.submit("alice", request("device.register", {{"nodeId", std::string(direction) == "input" ? "keys" : "speaker"}, {"deviceKey", direction}, {"direction", direction}}));
            pump(server, follower);
        }
        Json message;
        while (follower.poll("alice", message)) {}
        call(follower, "midi.send", {{"nodeId", "keys"}, {"sequence", "1"}, {"events", {{{"data", 0x644590}}}}}, "alice");
        render(*follower.renderer(), 32, 0); follower.service();
        CHECK(follower.poll("alice", message) && message.at("event") == "midi.output");
        call(server, "device.register", {{"nodeId", "speaker"}, {"deviceKey", "other"}, {"direction", "output"}, {"takeOver", true}}, "bob");
        pump(server, follower);
        while (follower.poll("alice", message)) {}
        follower.midi_output(source(follower.document(), "speaker"), 42, 0x644590);
        CHECK(!follower.poll("alice", message) && !follower.poll("bob", message));
    });
}
}
