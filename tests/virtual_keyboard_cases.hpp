namespace {
Json virtual_note(const Engine& engine, const std::string& node_id, int note, int velocity) {
    return {{"nodeId", node_id}, {"incarnation", std::to_string(engine.document().nodes.at(node_id).incarnation)},
            {"note", note}, {"velocity", velocity}};
}
Json gated_instrument() {
    return Json::array({node("keys", "midi.input"), node("synth", "instrument", Json::object(), "root", {{"voices", 8}}),
        node("note", "note", Json::object(), "synth"),
        node("send", "group.output", Json::object(), "synth", {{"port", "audio"}}),
        wire("a", "keys", "out", "synth", "midi"), wire("b", "note", "gate", "send", "in"),
        wire("c", "synth", "audio", "master", "audio")});
}
void virtual_keyboard_tests() {
    test("master keyboards inject into MIDI inputs without taking device or onscreen note ownership", [] {
        Engine engine;
        edit(engine, gated_instrument());
        const auto incarnation = std::to_string(engine.document().nodes.at("keys").incarnation);
        auto control = [&](uint32_t data) {
            call(engine, "midi.control", {{"nodeId", "keys"}, {"incarnation", incarnation}, {"events", {{{"data", data}}}}}, "alice");
        };
        const auto before = engine.document().json();
        control(0x643c90);
        call(engine, "midi.note", virtual_note(engine, "keys", 60, 100), "alice");
        CHECK(render(*engine.renderer(), 32, 1)[0].back() == 2);
        call(engine, "midi.control", {{"nodeId", "keys"}, {"incarnation", incarnation}, {"release", true}}, "alice");
        CHECK(render(*engine.renderer(), 32, 1)[0].back() == 1);
        call(engine, "midi.note", virtual_note(engine, "keys", 60, 0), "alice");
        CHECK(render(*engine.renderer(), 32, 1)[0].back() == 0);
        CHECK(engine.document().json() == before);
        call(engine, "device.register", {{"nodeId", "keys"}, {"deviceKey", "hardware"}, {"direction", "input"}}, "device");
        const auto bound = engine.document().json();
        call(engine, "midi.send", {{"nodeId", "keys"}, {"sequence", "1"}, {"events", {{{"data", 0x643c90}}}}}, "device");
        control(0x7f40b0); control(0x643c90); control(0x003c80);
        CHECK(render(*engine.renderer(), 32, 1)[0].back() == 2);
        engine.disconnect("alice");
        CHECK(render(*engine.renderer(), 32, 1)[0].back() == 1);
        CHECK(engine.document().json() == bound);
        call(engine, "midi.control", {{"nodeId", "keys"}, {"incarnation", "stale"}, {"events", {{{"data", 0x643c90}}}}}, "bob", false);
        call(engine, "midi.control", {{"nodeId", "synth"}, {"incarnation", std::to_string(engine.document().nodes.at("synth").incarnation)}, {"events", {{{"data", 0x643c90}}}}}, "bob", false);
    });
    test("master keyboards keep sustain and release isolated between sessions", [] {
        Engine engine;
        edit(engine, gated_instrument());
        edit(engine, Json::array({node("seq", "sequencer", Json::object(), "root", {{"length", 4}, {"notes", Json::array()}}), wire("control", "seq", "out", "synth", "midi")}));
        const auto incarnation = std::to_string(engine.document().nodes.at("seq").incarnation);
        auto control = [&](const std::string& session, uint32_t data) {
            call(engine, "midi.control", {{"nodeId", "seq"}, {"incarnation", incarnation}, {"events", {{{"data", data}}}}}, session);
        };
        control("alice", 0x7f40b0); control("alice", 0x643c90); control("bob", 0x643c90);
        CHECK(render(*engine.renderer(), 32, 1)[0].back() == 2);
        control("alice", 0x003c80); control("bob", 0x003c80);
        CHECK(render(*engine.renderer(), 32, 1)[0].back() == 1);
        control("bob", 0x643c90);
        CHECK(render(*engine.renderer(), 32, 1)[0].back() == 2);
        engine.disconnect("alice");
        CHECK(render(*engine.renderer(), 32, 1)[0].back() == 1);
        call(engine, "midi.control", {{"nodeId", "seq"}, {"incarnation", incarnation}, {"release", true}}, "bob");
        CHECK(render(*engine.renderer(), 32, 1)[0].back() == 0);
    });
    test("virtual keyboards play without registration and validate notes and node incarnation", [] {
        Engine engine;
        edit(engine, gated_instrument());
        const auto before = engine.document().json();
        const auto on = virtual_note(engine, "keys", 60, 100);
        call(engine, "midi.note", on, "alice");
        CHECK(render(*engine.renderer(), 32, 1)[0].back() == 1);
        CHECK(call(engine, "midi.note", on, "alice")["result"]["accepted"] == 0);
        CHECK(render(*engine.renderer(), 32, 1)[0].back() == 1);
        for (const auto& bad : Json::array({virtual_note(engine, "keys", -1, 100), virtual_note(engine, "keys", 128, 100),
                    virtual_note(engine, "keys", 60, 128), virtual_note(engine, "master", 60, 100)}))
            call(engine, "midi.note", bad, "alice", false);
        auto fractional = on; fractional["note"] = 60.5;
        call(engine, "midi.note", fractional, "alice", false);
        CHECK(engine.document().json() == before);
        call(engine, "transport", {{"action", "panic"}}, "alice");
        render(*engine.renderer(), 32, 1);
        call(engine, "midi.note", on, "alice");
        CHECK(render(*engine.renderer(), 32, 1)[0].back() == 1);
        call(engine, "document.load", {{"document", before}});
        CHECK(call(engine, "midi.note", on, "alice", false)["error"]["code"] == "conflict");
        render(*engine.renderer(), 32, 1);
        call(engine, "midi.note", virtual_note(engine, "keys", 60, 100), "alice");
        CHECK(render(*engine.renderer(), 32, 1)[0].back() == 1);
    });
    test("virtual notes isolate sessions, device note-offs, sustain, and device release", [] {
        Engine engine;
        edit(engine, gated_instrument());
        call(engine, "device.register", {{"nodeId", "keys"}, {"deviceKey", "hardware"}, {"direction", "input"}}, "device");
        const auto before = engine.document().json();
        uint64_t sequence = 0;
        const auto device = [&](uint32_t data) {
            call(engine, "midi.send", {{"nodeId", "keys"}, {"sequence", std::to_string(++sequence)}, {"events", {{{"data", data}}}}}, "device");
        };
        device(0x643c90); // All three performers hold middle C.
        device(0x7f40b0); // Hardware sustain must not affect virtual notes.
        call(engine, "midi.note", virtual_note(engine, "keys", 60, 100), "alice");
        call(engine, "midi.note", virtual_note(engine, "keys", 60, 100), "bob");
        CHECK(render(*engine.renderer(), 32, 1)[0].back() == 3);
        call(engine, "midi.note", virtual_note(engine, "keys", 60, 0), "alice");
        CHECK(render(*engine.renderer(), 32, 1)[0].back() == 2);
        device(0x003c80);
        CHECK(render(*engine.renderer(), 32, 1)[0].back() == 2);
        call(engine, "midi.note", virtual_note(engine, "keys", 60, 0), "bob");
        CHECK(render(*engine.renderer(), 32, 1)[0].back() == 1);
        device(0x0040b0);
        CHECK(render(*engine.renderer(), 32, 1)[0].back() == 0);
        CHECK(engine.document().json() == before);
        device(0x643c90);
        call(engine, "midi.note", virtual_note(engine, "keys", 60, 100), "alice");
        CHECK(render(*engine.renderer(), 32, 1)[0].back() == 2);
        // Unrelated plan replacement preserves each performer's note identity.
        edit(engine, Json::array({node("unused", "constant")}));
        CHECK(render(*engine.renderer(), 32, 1)[0].back() == 2);
        call(engine, "device.unregister", {{"nodeId", "keys"}}, "device");
        CHECK(render(*engine.renderer(), 32, 1)[0].back() == 1);
        engine.disconnect("alice");
        CHECK(render(*engine.renderer(), 32, 1)[0].back() == 0);
    });
    test("virtual MIDI remains local to followers and disconnect releases external notes", [] {
        Engine server({48000, false, false}), follower({48000, true, true});
        edit(server, gated_instrument());
        edit(server, Json::array({node("output", "midi.output"), wire("external", "keys", "out", "output", "in")}));
        follower.connect_upstream(); pump(server, follower);
        Json message;
        while (server.poll("@runtime", message)) {}
        const auto before = server.document().json();
        call(follower, "midi.note", virtual_note(follower, "keys", 60, 100), "alice");
        call(follower, "midi.note", virtual_note(follower, "keys", 64, 100), "bob");
        CHECK(!follower.poll_upstream(message));
        CHECK(render(*follower.renderer(), 32, 1)[0].back() == 2);
        CHECK(midi_events(*follower.renderer()).size() == 2);
        follower.disconnect("alice");
        CHECK(render(*follower.renderer(), 32, 1)[0].back() == 1);
        const auto output = midi_events(*follower.renderer());
        CHECK(output.size() == 1 && output[0].data == 0x003c80);
        pump(server, follower);
        CHECK(server.document().json() == before);
        CHECK(!server.poll("@runtime", message));
        follower.disconnect_upstream();
        call(follower, "midi.note", virtual_note(follower, "keys", 60, 100), "bob", false);
    });
}
}
