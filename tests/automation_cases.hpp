namespace {
Json lane_data(std::string target, std::string port, double length, Json points, bool loop = false,
               std::string interpolation = "linear") {
    return {{"target", {{"nodeId", target}, {"portId", port}}},
            {"length", length},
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
                                 node("lane", "automation", Json::object(), "root", data)}));
}
void automation_tests() {
    test("automation linear channels have exact endpoints and bypass smoothing", [] {
        const auto d = automation_document(
            lane_data("value", "value", 8.0 / 24000, {point(0, {0, 1}), point(8.0 / 24000, {1, 0})}));
        auto r = renderer(d);
        const auto manual = render(*r, 2);
        CHECK(manual[0][0] == -1 && manual[1][0] == -2);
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
            lane_data("value", "value", 8.0 / 24000,
                      {point(0, {2}), point(3.0 / 24000, {4}), point(8.0 / 24000, {9})}, true, "hold"),
            {0});
        auto r = renderer(d);
        start(*r);
        const auto audio = render(*r, 19, 1)[0];
        for (unsigned i = 0; i < audio.size(); ++i)
            CHECK(audio[i] == (i % 8 < 3 ? 2 : 4));
    });
    test("automation follows tempo, seek and transport stop", [] {
        auto d = automation_document(lane_data("value", "value", 1, {point(0, {0}), point(1, {1})}), {-.5});
        auto r = renderer(d);
        start(*r);
        Event tempo;
        tempo.kind = EventKind::tempo;
        tempo.frame = 6000;
        tempo.value = 60;
        CHECK(r->enqueue(tempo));
        const auto audio = render(*r, 42001, 1)[0];
        CHECK(std::abs(audio[6000] - .25f) < 1e-6);
        CHECK(std::abs(audio[18000] - .5f) < 1e-6);
        CHECK(audio[42000] == 1);
        Event seek;
        seek.kind = EventKind::seek;
        seek.value = .25f;
        CHECK(r->enqueue(seek));
        CHECK(std::abs(render(*r, 1, 1)[0][0] - .25f) < 1e-6);
        Event stop;
        stop.kind = EventKind::stop;
        CHECK(r->enqueue(stop));
        CHECK(render(*r, 1, 1)[0][0] == -.5f);
        seek.value = .75f;
        CHECK(r->enqueue(seek));
        CHECK(render(*r, 1, 1)[0][0] == -.5f);
        start(*r);
        CHECK(std::abs(render(*r, 1, 1)[0][0] - .75f) < 1e-6);
    });
    test("manual edits under automation persist and return on stop", [] {
        Engine e;
        auto d = automation_document(lane_data("value", "value", 4, {point(0, {.75})}), {0});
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
        d.apply(Json::array({node("lane", "automation", Json::object(), "root",
                                  lane_data("osc", "value", 1, {point(0, {0}), point(1, {1})}))}),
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
            "value", "value", 1, {point(0, {.1, .9}), point(.125, {.8, .2}), point(.75, {.2, .8})}, true));
        d.transport["tempo"] = 137;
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
        auto d = automation_document(lane_data("value", "value", 4, {point(0, {0, 1}), point(4, {1, 0})}));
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
        const auto valid = lane_data("value", "value", 4, {point(0, {0}), point(4, {1})});
        for (int fault = 0; fault < 7; ++fault) {
            auto data = valid;
            if (fault == 0)
                data["target"]["nodeId"] = "missing";
            if (fault == 1)
                data["target"]["portId"] = "missing";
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
                 {{"operations", {node("lane", "automation", Json::object(), "root", data)}}}, "test", false);
            CHECK(e.document().json() == before);
        }
        edit(e, Json::array({node("lane", "automation", Json::object(), "root", valid)}));
        call(e, "transaction",
             {{"operations", {node("duplicate", "automation", Json::object(), "root", valid)}}}, "test",
             false);
        call(e, "transaction",
             {{"operations",
               {{{"op", "parameter.set"}, {"nodeId", "value"}, {"portId", "value"}, {"values", {0, 1}}}}}},
             "test", false);
        call(e, "transaction",
             {{"operations",
               {node("source", "constant"), wire("connect", "source", "out", "value", "value")}}},
             "test", false);
        auto disabled = valid;
        disabled["enabled"] = false;
        edit(e, Json::array({{{"op", "node.data"}, {"id", "lane"}, {"data", disabled}},
                             node("source", "constant"),
                             wire("connect", "source", "out", "value", "value")}));
        CHECK(compile(e.document()).automation.empty());
    });
    test("automation edits replicate and target deletion removes dependent lanes", [] {
        Engine master({48000, false, false}), slave({48000, false, true});
        slave.connect_upstream();
        pump(master, slave);
        slave.submit(
            "test",
            request("transaction",
                    {{"operations",
                      Json::array({node("value", "constant", {{"value", {0}}}),
                                   node("lane", "automation", Json::object(), "root",
                                        lane_data("value", "value", 4, {point(0, {0}), point(4, {1})}))})}}));
        pump(master, slave);
        CHECK(master.document().json() == slave.document().json());
        CHECK(master.document().nodes.contains("lane"));
        edit(master, Json::array({{{"op", "node.delete"}, {"id", "value"}}}));
        pump(master, slave);
        CHECK(!master.document().nodes.contains("lane"));
        CHECK(master.document().json() == slave.document().json());
    });
}
} // namespace
