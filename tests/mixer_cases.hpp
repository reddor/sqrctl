#include "sqrctl/preset.hpp"
namespace {
void mixer_tests() {
    test("Mixer Sum is permanent and old snapshots migrate without changing existing routes", [] {
        Engine e;
        CHECK(e.document().nodes.at("mixer-sum").type == "mixer.sum");
        for (auto op : {node("another-sum", "mixer.sum"), Json{{"op", "node.delete"}, {"id", "mixer-sum"}},
                        Json{{"op", "node.move"}, {"id", "mixer-sum"}, {"parent", "root"}}})
            CHECK(call(e, "transaction", {{"operations", Json::array({op})}}, "test", false)["ok"] == false);
        auto old = document(basic()).json();
        std::erase_if(old["nodes"].get_ref<Json::array_t&>(), [](const Json& n) { return n["id"] == "mixer-sum"; });
        std::erase_if(old["connections"].get_ref<Json::array_t&>(), [](const Json& n) { return n["id"] == "mixer-master"; });
        auto migrated = Document::from_json(old);
        migrated.validate();
        CHECK(migrated.edges.contains("a"));
        CHECK(migrated.nodes.contains("mixer-sum"));
        migrated.edges.erase("mixer-master");
        CHECK(!Document::from_json(migrated.json()).edges.contains("mixer-master"));
    });
    test("mixer channels combine local and remote inputs across groups and route through buses once", [] {
        auto d = document(Json::array({node("group", "group"),
            node("source", "constant", {{"value", {.2, .4}}}, "group"),
            node("channel", "mixer.channel", {{"gain", {.5}}}, "group", {{"target", "bus"}}),
            node("remote", "mixer.sendto", {{"in", {.6, .8}}, {"gain", {.5}}}, "root", {{"target", "channel"}}),
            node("bus", "mixer.channel", {{"gain", {.5}}}),
            wire("local", "source", "out", "channel", "in")}));
        const auto original = d.json();
        auto spec = compile(d);
        CHECK(d.json() == original);
        Renderer r; r.submit(std::make_unique<PreparedPlan>(decode_plan(encode_plan(spec))));
        auto output = render(r, 16);
        CHECK(std::abs(output[0][0] - .125f) < 1e-6f);
        CHECK(std::abs(output[1][0] - .2f) < 1e-6f);
        d.nodes.at("channel").data["target"] = "";
        auto silent = renderer(d);
        CHECK(render(*silent, 16)[0][0] == 0);
    });
    test("mixer mono uses equal-power pan and stereo uses balance", [] {
        auto d = document(Json::array({node("channel", "mixer.channel", {{"in", {1}}})}));
        auto r = renderer(d); auto centered = render(*r, 1);
        CHECK(std::abs(centered[0][0] - std::sqrt(.5f)) < 1e-6f);
        CHECK(centered[0][0] == centered[1][0]);
        d.nodes.at("channel").parameters["pan"] = {-1};
        r = renderer(d); auto left = render(*r, 1);
        CHECK(left[0][0] == 1 && left[1][0] == 0);
        d.nodes.at("channel").parameters = {{"in", {.3, .7}}, {"pan", {0}}};
        r = renderer(d); auto stereo = render(*r, 1);
        CHECK(std::abs(stereo[0][0] - .3f) < 1e-6f && std::abs(stereo[1][0] - .7f) < 1e-6f);
    });
    test("live solo preserves buses and effect returns without admitting unrelated sources", [] {
        auto d = document(Json::array({
            node("a", "mixer.channel", {{"in", {.2, .4}}}, "root", {{"target", "bus"}}),
            node("b", "mixer.channel", {{"in", {.3, .6}}}, "root", {{"target", "bus"}}),
            node("bus", "mixer.channel"), node("receive", "mixer.channel", Json::object(), "root", {{"target", ""}}),
            node("send", "mixer.sendto", {{"gain", {.5}}}, "root", {{"target", "receive"}}),
            node("fx", "gain"), node("return", "mixer.channel"),
            wire("tap", "a", "pre", "send", "in"), wire("effect", "receive", "out", "fx", "in"),
            wire("wet", "fx", "out", "return", "in")}));
        auto r = renderer(d);
        CHECK(std::abs(render(*r, 1)[0][0] - .6f) < 1e-6f);
        auto parameter = [&](const std::string& node, const std::string& port, float value) {
            Event e; e.kind = EventKind::parameter; e.key = parameter_key(d.nodes.at(node), port, 0); e.value = value;
            CHECK(r->enqueue(e));
        };
        parameter("a", "solo", 1);
        auto solo = render(*r, 3000);
        CHECK(std::abs(solo[0].back() - .3f) < 1e-5f && std::abs(solo[1].back() - .6f) < 1e-5f);
        parameter("a", "gain", 0);
        CHECK(std::abs(render(*r, 3000)[0].back() - .1f) < 1e-5f); // Pre-fader send survives fader down.
        parameter("a", "mute", 1);
        CHECK(render(*r, 3000)[0].back() == 0); // Mute also closes pre-fader sends.
        parameter("a", "mute", 0); parameter("a", "gain", 1); parameter("a", "solo", 0);
        parameter("bus", "solo", 1);
        CHECK(std::abs(render(*r, 3000)[0].back() - .5f) < 1e-5f);
    });
    test("mixer meters expose independent stereo RMS peaks and clipping after channel controls", [] {
        auto d = document(Json::array({node("channel", "mixer.channel", {{"in", {.25, .5}}, {"gain", {4}}})}));
        auto r = renderer(d);
        Json request = {{"edges", {"@mixer channel/out", "@mixer channel/in", "@mixer mixer-sum/out"}}};
        monitor_read(r.get(), request, "meter");
        auto output = render(*r, 6000);
        auto readings = monitor_read(r.get(), request, "meter")["edges"];
        CHECK(readings[0]["ready"] == true);
        CHECK(readings[0]["peaks"] == Json::array({1, 2}));
        CHECK(readings[0]["rmsChannels"] == Json::array({1, 2}));
        CHECK(readings[0]["clips"].get<uint32_t>() > 0);
        CHECK(readings[1]["rmsChannels"] == Json::array({.25, .5}));
        CHECK(readings[2]["rmsChannels"] == Json::array({1, 2}));
        Event mute; mute.kind = EventKind::parameter; mute.key = parameter_key(d.nodes.at("channel"), "mute", 0); mute.value = 1;
        CHECK(r->enqueue(mute));
        for (int i = 0; i < 4; ++i) { render(*r, 3000); readings = monitor_read(r.get(), request, "meter")["edges"]; }
        CHECK(readings[0]["rms"] == 0);
        CHECK(readings[1]["rms"].get<float>() > .25f);
    });
    test("wired solo uses a positive threshold and mixer plans preserve irregular callback timing", [] {
        auto d = document(Json::array({node("control", "constant", {{"value", {-1}}}),
            node("a", "mixer.channel", {{"in", {.2, .4}}}), node("b", "mixer.channel", {{"in", {.3, .6}}}),
            wire("solo-control", "control", "out", "a", "solo")}));
        auto r = renderer(d), chunks = renderer(d);
        CHECK(std::abs(render(*r, 1)[0][0] - .5f) < 1e-6f);
        render(*chunks, 1);
        Event e; e.kind = EventKind::parameter; e.key = parameter_key(d.nodes.at("control"), "value", 0); e.value = 1; e.frame = 83;
        CHECK(r->enqueue(e)); CHECK(chunks->enqueue(e));
        const auto whole = render(*r, 3000);
        size_t frame = 0;
        for (auto size : {7u, 13u, 32u, 128u, 257u, 2563u}) {
            const auto part = render(*chunks, size);
            for (size_t c = 0; c < 2; ++c) for (size_t i = 0; i < size; ++i)
                CHECK(std::abs(part[c][i] - whole[c][frame + i]) < 1e-6f);
            frame += size;
        }
        CHECK(std::abs(whole[0].back() - .2f) < 1e-5f);
    });
    test("mixer validation rejects voice-local nodes controls widths and hidden cycles atomically", [] {
        Engine e;
        edit(e, Json::array({node("instrument", "instrument"), node("inside", "group", Json::object(), "instrument"),
                             node("a", "mixer.channel"), node("b", "mixer.channel")}));
        const auto before = e.document().json();
        const auto invalid = Json::array({node("channel", "mixer.channel", Json::object(), "inside"),
            node("send", "mixer.sendto", Json::object(), "inside"),
            Json{{"op", "node.move"}, {"id", "a"}, {"parent", "inside"}},
            Json{{"op", "parameter.set"}, {"nodeId", "a"}, {"portId", "pan"}, {"values", {0, 0}}}});
        for (const auto& op : invalid) {
            CHECK(call(e, "transaction", {{"operations", Json::array({op})}}, "test", false)["ok"] == false);
            CHECK(e.document().json() == before);
        }
        auto response = call(e, "transaction", {{"operations", Json::array({
            Json{{"op", "node.data"}, {"id", "a"}, {"data", {{"target", "b"}}}},
            Json{{"op", "node.data"}, {"id", "b"}, {"data", {{"target", "a"}}}}})}}, "test", false);
        CHECK(response["error"]["code"] == "cycle");
        CHECK(response["error"]["message"].get<std::string>().find(" -> ") != std::string::npos);
        CHECK(e.document().json() == before);
        CHECK(call(e, "transaction", {{"operations", Json::array({
            node("wide", "constant", {{"value", {1, 2, 3}}}), wire("wide-in", "wide", "out", "a", "in")})}}, "test", false)["ok"] == false);
    });
    test("mixer destination deletion disconnects dependent routes and presets remap internal targets", [] {
        auto d = document(Json::array({node("group", "group"), node("external", "mixer.channel"),
            node("channel", "mixer.channel", Json::object(), "group"),
            node("send", "mixer.sendto", Json::object(), "group", {{"target", "channel"}}),
            node("outside", "mixer.sendto", Json::object(), "group", {{"target", "external"}})}));
        auto capture = capture_preset(d, {{"nodeId", "group"}, {"presetId", "test.mixer"}, {"title", "Mixer group"}});
        CHECK(capture["warnings"].size() == 1);
        auto inserted = insert_preset(d, capture["preset"], Json::object());
        CHECK(inserted.document.nodes.size() == d.nodes.size() + 4);
        size_t references = 0;
        for (const auto& [id, n] : inserted.document.nodes)
            if (!d.nodes.contains(id) && n.type == "mixer.sendto" && !n.data.value("target", std::string()).empty()) {
                CHECK(!d.nodes.contains(n.data.at("target")));
                CHECK(inserted.document.nodes.at(n.data.at("target")).type == "mixer.channel");
                ++references;
            }
        CHECK(references == 1);
        d.apply(Json::array({Json{{"op", "node.delete"}, {"id", "channel"}}}), "test");
        d.validate();
        CHECK(d.nodes.at("send").data["target"] == "");
    });
}
} // namespace
