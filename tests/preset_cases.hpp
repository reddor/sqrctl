#include "sqrctl/preset.hpp"
void preset_tests() {
    test("presets capture and instantiate wired automation without target references", [] {
        Engine e;
        edit(e, Json::array({node("g", "group"),
                             node("lane", "automation", Json::object(), "g",
                                  {{"length", 4}, {"points", {point(0, {.25, .75}), point(4, {.75, .25})}}}),
                             node("send", "group.output", Json::object(), "g", {{"port", "out"}}),
                             wire("a", "lane", "out", "send", "in")}));
        const auto preset =
            call(e, "preset.capture", {{"nodeId", "g"}, {"presetId", "curve"}, {"title", "Curve"}})
                .at("result")
                .at("preset");
        const std::string first =
            call(e, "preset.instantiate", {{"preset", preset}}).at("result").at("rootId");
        const std::string second =
            call(e, "preset.instantiate", {{"preset", preset}}).at("result").at("rootId");
        edit(e, Json::array({node("out", "audio.output"), wire("b", first, "out", "out", "in"),
                             wire("c", second, "out", "out", "in")}));
        const auto plan = compile(e.document());
        CHECK(plan.automation.size() == 3);
        CHECK(plan.automation[0].targets != plan.automation[1].targets);
        const auto audio = render(*e.renderer(), 1);
        CHECK(audio[0][0] == .5f && audio[1][0] == 1.5f);
    });
    auto fixture = [] {
        auto operations = Json::array(
            {node("g", "group", {{"level", {0.3, 0.7}}}), node("tone", "group", Json::object(), "g"),
             node("osc", "oscillator", {{"frequency", {220}}}, "tone"),
             node("tone-out", "group.output", Json::object(), "tone", {{"port", "audio"}}),
             node("level", "group.input", {{"default", {1}}}, "g", {{"port", "level"}}),
             node("gain", "gain", Json::object(), "g"),
             node("send", "group.output", Json::object(), "g", {{"port", "audio"}}),
             node("out", "audio.output"), wire("a", "osc", "out", "tone-out", "in"),
             wire("b", "tone", "audio", "gain", "in"), wire("c", "level", "out", "gain", "gain"),
             wire("d", "gain", "out", "send", "in"), wire("e", "g", "audio", "out", "in")});
        Json metadata = {{"sliders", {{"level", {{"min", 0}, {"max", 2}, {"step", 0.01}}}}}};
        operations.push_back(
            {{"op", "node.metadata.set"}, {"id", "g"}, {"key", "org.example.editor"}, {"value", metadata}});
        return operations;
    };
    test("presets preserve nested graphs, ports, defaults and independent instance identity", [&] {
        Engine e;
        edit(e, fixture());
        const auto before = e.document().json();
        const auto oscillator_incarnation = e.document().nodes.at("osc").incarnation;
        auto captured =
            call(e, "preset.capture", {{"nodeId", "g"}, {"presetId", "my-effect"}, {"title", "My effect"}})
                .at("result");
        const auto preset = captured.at("preset");
        CHECK(e.document().json() == before);
        CHECK(preset.at("graph").at("nodes").size() == 7);
        for (const auto& n : preset.at("graph").at("nodes"))
            CHECK(!n.contains("incarnation"));
        auto inserted =
            call(e, "preset.instantiate",
                 {{"preset", preset}, {"position", {20, 40}}, {"expectedRevision", before.at("revision")}})
                .at("result");
        const std::string first = inserted.at("rootId");
        const auto& instance = e.document().nodes.at(first);
        CHECK(instance.parameters == e.document().nodes.at("g").parameters);
        CHECK(instance.metadata.at("org.example.editor").at("sliders") ==
              e.document().nodes.at("g").metadata.at("org.example.editor").at("sliders"));
        CHECK(instance.metadata.at("org.example.editor").at("position") == Json::array({20, 40}));
        const std::string second =
            call(e, "preset.instantiate", {{"preset", preset}}).at("result").at("rootId");
        CHECK(first != second);
        CHECK(e.document().nodes.at(first).incarnation != e.document().nodes.at(second).incarnation);
        edit(
            e,
            Json::array(
                {{{"op", "parameter.set"}, {"nodeId", first}, {"portId", "level"}, {"values", {0.1, 0.2}}}}));
        CHECK(e.document().nodes.at(second).parameters.at("level") == Json::array({0.3, 0.7}));
        CHECK(e.document().nodes.at("osc").incarnation == oscillator_incarnation);
        Engine fresh;
        call(fresh, "document.load", {{"document", e.document().json()}});
        CHECK(fresh.document().nodes.at(first).parameters == e.document().nodes.at(first).parameters);
    });
    test("presets remap automation and reject external targets", [&] {
        Engine e;
        auto ops = fixture();
        ops.push_back(
            node("auto", "automation", Json::object(), "g",
                 {{"target", {{"nodeId", "osc"}, {"portId", "frequency"}}},
                  {"length", 1},
                  {"points", {{{"beat", 0}, {"values", {220}}}, {{"beat", 1}, {"values", {440}}}}}}));
        edit(e, ops);
        auto preset =
            call(e, "preset.capture", {{"nodeId", "g"}, {"presetId", "automated"}, {"title", "Automated"}})
                .at("result")
                .at("preset");
        auto result = call(e, "preset.instantiate", {{"preset", preset}}).at("result");
        std::string local_lane, local_target;
        for (const auto& n : preset.at("graph").at("nodes"))
            if (n.at("type") == "automation") {
                local_lane = n.at("id");
                local_target = n.at("data").at("target").at("nodeId");
            }
        CHECK(e.document()
                  .nodes.at(result.at("idMap").at(local_lane).get<std::string>())
                  .data.at("target")
                  .at("nodeId") == result.at("idMap").at(local_target));
        edit(e, Json::array({{{"op", "node.move"}, {"id", "osc"}, {"parent", "root"}},
                             {{"op", "disconnect"}, {"id", "a"}}}));
        call(e, "preset.capture", {{"nodeId", "g"}, {"presetId", "bad"}, {"title", "Bad"}}, "test", false);
    });
    test("preset context and invalid insertions reject without changing the graph", [] {
        Engine e;
        edit(e, instrument());
        auto instrument_preset =
            call(e, "preset.capture", {{"nodeId", "synth"}, {"presetId", "synth"}, {"title", "Synth"}})
                .at("result")
                .at("preset");
        const auto before = e.document().json();
        call(e, "preset.instantiate", {{"preset", instrument_preset}, {"parent", "synth"}}, "test", false);
        call(e, "preset.instantiate", {{"preset", instrument_preset}, {"expectedRevision", "0"}}, "test",
             false);
        auto invalid = instrument_preset;
        invalid["requirements"]["nodeTypes"]["oscillator"] = 99;
        call(e, "preset.instantiate", {{"preset", invalid}}, "test", false);
        invalid = instrument_preset;
        invalid["graph"]["nodes"][0]["incarnation"] = "1";
        call(e, "preset.instantiate", {{"preset", invalid}}, "test", false);
        CHECK(e.document().json() == before);
        edit(e, Json::array({node("voice", "group", Json::object(), "synth"),
                             node("pitch", "note", Json::object(), "voice"),
                             node("port", "group.output", Json::object(), "voice", {{"port", "pitch"}}),
                             wire("voice-wire", "pitch", "pitch", "port", "in")}));
        auto voice =
            call(e, "preset.capture", {{"nodeId", "voice"}, {"presetId", "voice"}, {"title", "Voice"}})
                .at("result")
                .at("preset");
        CHECK(voice.at("requirements").at("context") == "instrument");
        call(e, "preset.instantiate", {{"preset", voice}}, "test", false);
        call(e, "preset.instantiate", {{"preset", voice}, {"parent", "synth"}});
        edit(e, Json::array({node("device", "midi.input", Json::object(), "voice")}));
        call(e, "preset.capture", {{"nodeId", "voice"}, {"presetId", "voice"}, {"title", "Voice"}}, "test",
             false);
    });
    test("preset insertions relay and replicate as ordinary graph contents", [&] {
        Engine master({48000, false, false}), slave({48000, false, true});
        edit(master, fixture());
        auto preset =
            call(master, "preset.capture", {{"nodeId", "g"}, {"presetId", "effect"}, {"title", "Effect"}})
                .at("result")
                .at("preset");
        slave.connect_upstream();
        pump(master, slave);
        slave.submit("alice", request("preset.instantiate", {{"preset", preset}, {"parent", "root"}}));
        pump(master, slave);
        CHECK(master.document().nodes.size() == 16);
        CHECK(master.document().json() == slave.document().json());
    });
}
