namespace {
Json lane_data(double length, Json points, bool loop = false,
               std::string interpolation = "linear") {
    return {{"length", length},
            {"points", points},
            {"loop", loop},
            {"interpolation", interpolation}};
}
Json point(double beat, Json values) {
    return {{"beat", beat}, {"values", values}};
}
Document automation_document(Json data, Json manual = {-1, -2}) {
    return document(Json::array({node("value", "constant", {{"value", manual}}), node("out", "audio.output"),
                                 wire("out", "value", "out", "out", "in"),
                                 node("lane", "automation", Json::object(), "root", data), wire("control", "lane", "out", "value", "value")}));
}
void automation_tests() {
    test("transport beats and fractional phase follow the sample clock", [] {
        auto d = document(Json::array({
            node("clock", "transport.beats"), node("fraction", "frac"), node("pair", "channel.merge"),
            node("out", "audio.output"), wire("a", "clock", "out", "fraction", "in"),
            wire("b", "fraction", "out", "pair", "a"), wire("c", "clock", "phase", "pair", "b"),
            wire("d", "pair", "out", "out", "in")}));
        auto r = std::make_unique<Renderer>();
        r->submit(std::make_unique<PreparedPlan>(decode_plan(encode_plan(compile(d)))));
        Event seek;
        seek.kind = EventKind::seek;
        seek.value = 3.75f;
        CHECK(r->enqueue(seek));
        CHECK(render(*r, 64)[0].back() == .75f);
        start(*r);
        const auto audio = render(*r, 6002);
        for (unsigned i = 0; i < 6002; ++i) {
            const double beat = 3.75 + i / 24000.0;
            CHECK(audio[0][i] == float(beat) - std::floor(float(beat)));
            CHECK(std::abs(audio[1][i] - (beat - std::floor(beat))) < 1e-7);
        }
        seek.value = 8192.25f;
        CHECK(r->enqueue(seek));
        const auto late = render(*r, 2);
        CHECK(late[1][0] == .25f);
        CHECK(std::abs(late[1][1] - (.25 + 1.0 / 24000)) < 1e-7);
    });
    test("transport status follows the rendered beat, tempo, stop and seek", [] {
        Engine engine;
        CHECK(call(engine, "status").at("result").at("beat") == 0);
        CHECK(call(engine, "status").at("result").at("playing") == false);
        call(engine, "transport", {{"action", "play"}});
        render(*engine.renderer(), 24000, 1);
        auto status = call(engine, "status").at("result");
        CHECK(std::abs(status.at("beat").get<double>() - 1) < 1e-8);
        CHECK(status.at("playing") == true);
        CHECK(status.at("tempo") == 120);
        call(engine, "transport", {{"action", "stop"}});
        render(*engine.renderer(), 4800, 1);
        CHECK(call(engine, "status").at("result").at("beat") == status.at("beat"));
        CHECK(call(engine, "status").at("result").at("playing") == false);
        call(engine, "transport", {{"action", "seek"}, {"beat", 7.5}});
        render(*engine.renderer(), 128, 1);
        CHECK(call(engine, "status").at("result").at("beat") == 7.5);
        edit(engine, Json::array({{{"op", "parameter.set"}, {"nodeId", "master"}, {"portId", "bpm"}, {"values", {60}}}}));
        render(*engine.renderer(), 4800, 1);
        CHECK(std::abs(call(engine, "status").at("result").at("tempo").get<double>() - 60) < .001);
        call(engine, "transport", {{"action", "play"}});
        render(*engine.renderer(), 48000, 1);
        CHECK(std::abs(call(engine, "status").at("result").at("beat").get<double>() - 8.5) < .0001);
    });
    test("automation signal fans out in stereo and survives downstream deletion", [] {
        Json data = {{"length", 8.0 / 24000}, {"points", {point(0, {0, 1}), point(8.0 / 24000, {1, 0})}}};
        auto d = document(
            Json::array({node("lane", "automation", Json::object(), "root", data), node("sum", "add"),
                         node("out", "audio.output"), wire("a", "lane", "out", "sum", "a"),
                         wire("b", "lane", "out", "sum", "b"), wire("c", "sum", "out", "out", "in")}));
        CHECK(d.outputs(d.nodes.at("lane")).front().id == "out");
        const auto plan = compile(d);
        CHECK(decode_plan(encode_plan(plan)).automation == plan.automation);
        auto r = std::make_unique<Renderer>();
        r->submit(std::make_unique<PreparedPlan>(decode_plan(encode_plan(plan))));
        CHECK(render(*r, 1)[1][0] == 2); // Stopped: first point.
        start(*r);
        const auto audio = render(*r, 12);
        for (unsigned i = 0; i < 12; ++i) {
            const float value = std::min(i / 8.0f, 1.0f);
            CHECK(std::abs(audio[0][i] - value * 2) < 1e-6);
            CHECK(std::abs(audio[1][i] - (1 - value) * 2) < 1e-6);
        }
        Event stop;
        stop.kind = EventKind::stop;
        CHECK(r->enqueue(stop));
        const auto idle = render(*r, 1);
        CHECK(idle[0][0] == 2 && idle[1][0] == 0);
        d.nodes.at("lane").data["enabled"] = false;
        r = renderer(d);
        start(*r);
        CHECK(render(*r, 32)[1].back() == 2);
        d.apply(Json::array({{{"op", "node.delete"}, {"id", "sum"}}}), "test");
        d.validate();
        CHECK(d.nodes.contains("lane"));
    });
    test("automation signal inside an instrument follows transport and is shared by voices", [] {
        auto d = document(instrument());
        auto& osc = d.nodes.at("osc");
        osc.type = "automation";
        osc.parameters = Json::object();
        osc.data = {{"length", 1}, {"points", {point(0, {0}), point(1, {1})}}};
        d.edges.erase("b");
        auto& env = d.nodes.at("env");
        env.type = "adsr";
        env.parameters = {{"attack", {0}}, {"decay", {0}}, {"sustain", {1}}, {"release", {0}}};
        d.validate();
        auto r = renderer(d);
        start(*r);
        for (unsigned i = 0; i < 3; ++i) {
            Event on;
            on.source = source(d, "keyboard");
            on.frame = 6000 * i;
            on.data = 0x90 | ((60 + i) << 8) | (100 << 16);
            CHECK(r->enqueue(on));
        }
        const auto audio = render(*r, 12001, 1)[0];
        CHECK(std::abs(audio[6000] - .5f) < 1e-6);
        CHECK(std::abs(audio[12000] - 1.5f) < 1e-6);
        d.revision = 1;
        d.nodes.at("osc").data["points"] = {point(0, {.25}), point(1, {.25})};
        r->submit(std::make_unique<PreparedPlan>(compile(d)));
        CHECK(render(*r, 1, 1)[0][0] == .75f);
    });
    test("unconnected automation validates its output width", [] {
        for (const Json values : {Json::array(), Json(std::vector<float>(33, 0)), Json::array({0})}) {
            auto data = Json{{"length", 1}, {"points", {point(0, values), point(1, {0, 1})}}};
            Engine e;
            call(e, "transaction",
                 {{"operations", {node("lane", "automation", Json::object(), "root", data), wire("control", "lane", "out", "value", "value")}}}, "test", false);
        CHECK(e.document().nodes.size() == 3);
        }
    });
    test("external stereo feedback loop has fading echoes at delay plus 32 sample intervals", [] {
        auto d = document(Json::array(
            {node("impulse", "automation", Json::object(), "root",
                  {{"length", 1},
                   {"interpolation", "hold"},
                   {"points", {point(0, {1}), point(1.0 / 24000, {0})}}}),
             node("sum", "add"),
             node("delay", "delay", {{"seconds", {64.0 / 48000, 96.0 / 48000}}, {"feedback", {0}}}),
             node("return", "gain", {{"gain", {.5}}}),
             node("memory", "feedback", Json::object(), "root", {{"channels", 2}}),
             node("out", "audio.output"), wire("a", "impulse", "out", "sum", "a"),
             wire("b", "memory", "out", "sum", "b"), wire("c", "sum", "out", "delay", "in"),
             wire("d", "delay", "out", "return", "in"), wire("e", "return", "out", "memory", "in"),
             wire("f", "delay", "out", "out", "in")}));
        auto a = renderer(d), b = renderer(d);
        start(*a);
        start(*b);
        const auto expected = render(*a, 600);
        for (unsigned c = 0; c < 2; ++c) {
            const unsigned delay = c == 0 ? 64 : 96, period = delay + feedback_quantum;
            for (unsigned i = 0; i < 600; ++i) {
                const float value =
                    i >= delay && (i - delay) % period == 0 ? std::pow(.5f, float((i - delay) / period)) : 0;
                CHECK(std::abs(expected[c][i] - value) < 1e-6);
            }
        }
        for (unsigned offset = 0; offset < 600;) {
            const unsigned frames = std::min(17u, 600 - offset);
            const auto actual = render(*b, frames);
            for (unsigned c = 0; c < 2; ++c)
                for (unsigned j = 0; j < frames; ++j)
                    CHECK(actual[c][j] == expected[c][offset + j]);
            offset += frames;
        }
    });
    test("automation linear channels have exact endpoints and bypass smoothing", [] {
        const auto d = automation_document(
            lane_data(8.0 / 24000, {point(0, {0, 1}), point(8.0 / 24000, {1, 0})}));
        auto r = renderer(d);
        const auto manual = render(*r, 2);
        CHECK(manual[0][0] == 0 && manual[1][0] == 1);
        start(*r);
        const auto audio = render(*r, 12);
        for (unsigned i = 0; i < 12; ++i) {
            const float value = std::min(i / 8.0f, 1.0f);
            CHECK(std::abs(audio[0][i] - value) < 1e-6);
            CHECK(std::abs(audio[1][i] - (1 - value)) < 1e-6);
        }
        CHECK(d.nodes.at("value").parameters.at("value") == Json({-1, -2}));
    });
    test("hold automation and loop boundaries are sample accurate", [] {
        auto d = automation_document(
            lane_data(8.0 / 24000,
                      {point(0, {2}), point(3.0 / 24000, {4}), point(8.0 / 24000, {9})}, true, "hold"),
            {0});
        auto r = renderer(d);
        start(*r);
        const auto audio = render(*r, 19, 1)[0];
        for (unsigned i = 0; i < audio.size(); ++i)
            CHECK(audio[i] == (i % 8 < 3 ? 2 : 4));
    });
    test("automation follows tempo, seek and transport stop", [] {
        auto d = automation_document(lane_data(1, {point(0, {0}), point(1, {1})}), {-.5});
        auto r = renderer(d);
        start(*r);
        Event tempo;
        tempo.kind = EventKind::parameter;
        tempo.key = parameter_key(d.nodes.at("master"), "bpm", 0);
        tempo.frame = 6000;
        tempo.value = 60;
        CHECK(r->enqueue(tempo));
        const auto audio = render(*r, 42001, 1)[0];
        CHECK(std::abs(audio[6000] - .25f) < 1e-6);
        CHECK(std::abs(audio[18000] - .5f) < .004);
        CHECK(audio[42000] == 1);
        Event seek;
        seek.kind = EventKind::seek;
        seek.value = .25f;
        CHECK(r->enqueue(seek));
        CHECK(std::abs(render(*r, 1, 1)[0][0] - .25f) < 1e-6);
        Event stop;
        stop.kind = EventKind::stop;
        CHECK(r->enqueue(stop));
        CHECK(std::abs(render(*r, 1, 1)[0][0] - (.25f + 1.0f / 48000)) < 1e-6);
        seek.value = .75f;
        CHECK(r->enqueue(seek));
        const auto stopped = render(*r, 4096, 1)[0];
        CHECK(std::all_of(stopped.begin(), stopped.end(), [](float value) { return value == .75f; }));
        start(*r);
        CHECK(std::abs(render(*r, 1, 1)[0][0] - .75f) < 1e-6);
    });
    test("wired automation leaves stored defaults intact until disconnected", [] {
        Engine e;
        auto d = automation_document(lane_data(4, {point(0, {.75})}), {0});
        call(e, "document.load", {{"document", d.json()}});
        call(e, "transport", {{"action", "play"}});
        CHECK(render(*e.renderer(), 1, 1)[0][0] == .75f);
        edit(e,
             Json::array(
                 {{{"op", "parameter.set"}, {"nodeId", "value"}, {"portId", "value"}, {"values", {.25}}}}));
        CHECK(render(*e.renderer(), 4096, 1)[0].back() == .75f);
        edit(e, Json::array({{{"op", "node.rename"}, {"id", "value"}, {"name", "keep both values"}}}));
        CHECK(render(*e.renderer(), 32, 1)[0].back() == .75f);
        call(e, "transport", {{"action", "stop"}});
        edit(e, Json::array({{{"op", "disconnect"}, {"id", "control"}}}));
        CHECK(std::abs(render(*e.renderer(), 1, 1)[0][0] - .25f) < 1e-5);
        CHECK(e.document().nodes.at("value").parameters.at("value") == Json({.25}));
    });
    test("automation is shared by existing and newly started voices", [] {
        auto d = document(instrument());
        d.nodes.at("osc").type = "constant";
        d.nodes.at("osc").parameters = {{"value", {0}}};
        d.edges.erase("b");
        d.nodes.at("env").type = "adsr";
        d.nodes.at("env").parameters = {{"attack", {0}}, {"decay", {0}}, {"sustain", {1}}, {"release", {0}}};
        d.apply(Json::array({node("lane", "automation", Json::object(), "synth",
                                  lane_data(1, {point(0, {0}), point(1, {1})})), wire("control", "lane", "out", "osc", "value")}),
                "test");
        auto r = renderer(d);
        start(*r);
        for (unsigned i = 0; i < 3; ++i) {
            Event on;
            on.source = source(d, "keyboard");
            on.frame = 6000 * i;
            on.data = 0x90 | ((60 + i) << 8) | (100 << 16);
            CHECK(r->enqueue(on));
        }
        const auto audio = render(*r, 16000, 1)[0];
        CHECK(audio[0] == 0 && std::abs(audio[6000] - .5f) < 1e-6 && std::abs(audio[12000] - 1.5f) < 1e-6);
        d.revision = 1;
        d.nodes.at("lane").name = "preserve voices";
        r->submit(std::make_unique<PreparedPlan>(compile(d)));
        CHECK(std::abs(render(*r, 1, 1)[0][0] - 2.0f) < 1e-6);
        d.revision = 2;
        d.nodes.at("lane").data["points"] = {point(0, {.25}), point(1, {.25})};
        r->submit(std::make_unique<PreparedPlan>(compile(d)));
        CHECK(render(*r, 1, 1)[0][0] == .75f); // Lane edits preserve held notes.
    });
    test("idle voices inherit the current shared manual parameter", [] {
        auto d = document(instrument());
        d.nodes.at("osc").type = "constant";
        d.nodes.at("osc").parameters = {{"value", {1}}};
        d.edges.erase("b");
        auto r = renderer(d);
        Event parameter;
        parameter.kind = EventKind::parameter;
        parameter.value = 0;
        parameter.key = parameter_key(d.nodes.at("osc"), "value", 0);
        CHECK(r->enqueue(parameter));
        render(*r, 1024, 1);
        Event on;
        on.source = source(d, "keyboard");
        on.data = 0x90 | (60 << 8) | (100 << 16);
        CHECK(r->enqueue(on));
        CHECK(std::abs(render(*r, 1, 1)[0][0]) < .001);
    });
    test("looping ramps agree across scalar and irregular block execution", [] {
        auto d = automation_document(lane_data(
            1, {point(0, {.1, .9}), point(.125, {.8, .2}), point(.75, {.2, .8})}, true));
        d.nodes.at("master").parameters["bpm"] = {137};
        auto a = std::make_unique<Renderer>(false, 1), b = std::make_unique<Renderer>(false, 32);
        for (auto* r : {a.get(), b.get()}) {
            r->submit(std::make_unique<PreparedPlan>(compile(d)));
            start(*r);
        }
        const auto expected = render(*a, 120000);
        for (unsigned offset = 0; offset < 120000;) {
            const auto frames = std::min(137u, 120000 - offset);
            const auto actual = render(*b, frames);
            for (unsigned c = 0; c < 2; ++c)
                for (unsigned i = 0; i < frames; ++i)
                    CHECK(std::abs(expected[c][offset + i] - actual[c][i]) < 1e-6);
            offset += frames;
        }
    });
    test("automation plans roundtrip and reject malformed runtime data", [] {
        auto d = automation_document(lane_data(4, {point(0, {0, 1}), point(4, {1, 0})}));
        const auto original = compile(d);
        CHECK(decode_plan(encode_plan(original)).automation == original.automation);
        for (int fault = 0; fault < 5; ++fault) {
            auto malformed = original;
            auto& lane = malformed.automation.front();
            if (fault == 0)
                lane.points.front().beat = .1;
            if (fault == 1)
                lane.points.back().beat = 5;
            if (fault == 2)
                lane.targets[1] = lane.targets[0];
            if (fault == 3)
                lane.points[0].values[0] = std::numeric_limits<float>::quiet_NaN();
            if (fault == 4)
                lane.length = -1;
            bool rejected = false;
            try {
                PreparedPlan prepared(decode_plan(encode_plan(malformed)));
            } catch (const std::exception&) {
                rejected = true;
            }
            CHECK(rejected);
        }
    });
    test("invalid automation edits reject atomically", [] {
        Engine e;
        edit(e, Json::array({node("value", "constant", {{"value", {0}}})}));
        const auto before = e.document().json();
        const auto valid = lane_data(4, {point(0, {0}), point(4, {1})});
        for (int fault = 0; fault < 7; ++fault) {
            auto data = valid;
            if (fault == 0)
                data["target"] = {{"nodeId", "value"}, {"portId", "value"}};
            if (fault == 1)
                data["length"] = 0;
            if (fault == 2)
                data["points"][1]["beat"] = 0;
            if (fault == 3)
                data["points"][0]["values"] = {0, 1};
            if (fault == 4)
                data["interpolation"] = "spline";
            if (fault == 5)
                data["points"][1]["beat"] = 5;
            if (fault == 6)
                data["points"][0]["beat"] = .1;
            call(e, "transaction",
                 {{"operations", {node("lane", "automation", Json::object(), "root", data), wire("control", "lane", "out", "value", "value")}}}, "test", false);
            CHECK(e.document().json() == before);
        }
        edit(e, Json::array({node("lane", "automation", Json::object(), "root", valid)}));
        edit(e, Json::array({node("duplicate", "automation", Json::object(), "root", valid),
                             wire("c1", "lane", "out", "value", "value"), wire("c2", "duplicate", "out", "value", "value")}));
        auto disabled = valid;
        disabled["enabled"] = false;
        edit(e, Json::array({{{"op", "node.data"}, {"id", "lane"}, {"data", disabled}},
                             {{"op", "node.data"}, {"id", "duplicate"}, {"data", disabled}}}));
        CHECK(compile(e.document()).automation.empty());
    });
    test("automation edits replicate and downstream deletion preserves the source", [] {
        Engine master({48000, false, false}), slave({48000, false, true});
        slave.connect_upstream();
        pump(master, slave);
        slave.submit(
            "test",
            request("transaction",
                    {{"operations",
                      Json::array({node("value", "constant", {{"value", {0}}}),
                                   node("lane", "automation", Json::object(), "root",
                                        lane_data(4, {point(0, {0}), point(4, {1})}))})}}));
        pump(master, slave);
        CHECK(master.document().json() == slave.document().json());
        CHECK(master.document().nodes.contains("lane"));
        edit(master, Json::array({{{"op", "node.delete"}, {"id", "value"}}}));
        pump(master, slave);
        CHECK(master.document().nodes.contains("lane"));
        CHECK(master.document().json() == slave.document().json());
    });
}
} // namespace
