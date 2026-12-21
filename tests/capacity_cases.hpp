void capacity_tests() {
    test("deep presets survive capture, instantiation, one transaction and snapshot reload", [] {
        Engine e;
        const auto limits = call(e, "hello").at("result").at("limits");
        CHECK(!limits.contains("nodes") && !limits.contains("connections"));
        CHECK(limits.at("requestBytes") == max_request_bytes && limits.at("operators") == max_operations);
        auto ops = Json::array({node("g", "group"), node("start", "constant", {{"value", {.25}}}, "g"),
                                node("end", "group.output", Json::object(), "g", {{"port", "audio"}})});
        std::string source = "start";
        auto adjustments = Json::array();
        for (int i = 0; i < 1200; ++i) {
            const auto id = "gain-" + std::to_string(i);
            ops.push_back(node(id, "gain", Json::object(), "g"));
            ops.push_back(wire("w-" + id, source, "out", id, "in"));
            adjustments.push_back({{"op", "parameter.set"}, {"nodeId", id}, {"portId", "gain"},
                                   {"values", {i == 0 ? .5 : 1.0}}});
            source = id;
        }
        ops.push_back(wire("end-wire", source, "out", "end", "in"));
        ops.push_back(wire("main", "g", "audio", "master", "audio"));
        edit(e, ops);
        CHECK(e.document().revision == 1);
        CHECK(render(*e.renderer(), 16)[0].back() == .25f);
        edit(e, adjustments);
        CHECK(e.document().revision == 2);
        CHECK(std::abs(render(*e.renderer(), 4096)[0].back() - .125f) < 1e-5f);
        const auto preset = call(e, "preset.capture", {{"nodeId", "g"}, {"presetId", "deep"}, {"title", "Deep"}})
                                .at("result").at("preset");
        CHECK(preset.at("graph").at("nodes").size() == 1203);
        Engine target;
        const std::string id = call(target, "preset.instantiate", {{"preset", preset}}).at("result").at("rootId");
        edit(target, Json::array({wire("main", id, "audio", "master", "audio")}));
        const auto snapshot = target.document().json();
        call(target, "document.load", {{"document", snapshot}});
        CHECK(render(*target.renderer(), 64)[0].back() == .125f);
        CHECK(decode_plan(target.plan_bytes()).root.ops.size() > 2048);
        const auto before = e.document().revision;
        const auto invalid = call(e, "transaction", {{"operations", Json::array({
            wire("cycle", source, "out", "gain-0", "in")})}}, "test", false);
        CHECK(invalid.at("error").at("code") == "cycle");
        CHECK(e.document().revision == before);
    });
    test("dense fan-in preserves every probe and sum across a plan transfer", [] {
        auto ops = Json::array();
        for (int i = 0; i < 64; ++i)
            ops.push_back(node("c" + std::to_string(i), "constant", {{"value", {1.0 / 4096}}}));
        for (int j = 0; j < 50; ++j) {
            const auto target = "g" + std::to_string(j);
            ops.push_back(node(target, "gain"));
            for (int i = 0; i < 64; ++i) {
                const auto source = "c" + std::to_string(i);
                ops.push_back(wire(source + target, source, "out", target, "in"));
            }
            ops.push_back(wire("w" + target, target, "out", "master", "audio"));
        }
        const auto d = Document::from_json(document(ops).json());
        CHECK(d.edges.size() > 3200);
        auto plan = decode_plan(encode_plan(compile(d)));
        CHECK(plan.probes.size() >= d.edges.size());
        Renderer r;
        r.submit(std::make_unique<PreparedPlan>(std::move(plan)));
        CHECK(render(r, 64)[0].back() == 3200.f / 4096);
    });
    test("expanded voice cost still rejects an oversized edit atomically", [] {
        Engine e;
        edit(e, basic());
        const auto before = e.document().json();
        auto ops = Json::array({node("inst", "instrument", Json::object(), "root", {{"voices", 32}}),
                                node("end", "group.output", Json::object(), "inst", {{"port", "audio"}}),
                                wire("main", "inst", "audio", "master", "audio")});
        for (int i = 0; i < 34; ++i) {
            const auto id = "g" + std::to_string(i);
            ops.push_back(node(id, "gain", {{"gain", std::vector<float>(32, 1)}}, "inst"));
            ops.push_back(wire("w" + id, id, "out", "end", "in"));
        }
        const auto result = call(e, "transaction", {{"operations", ops}}, "test", false);
        CHECK(result.at("error").at("code") == "capacity");
        CHECK(e.document().json() == before);
        CHECK(std::abs(render(*e.renderer(), 16)[0].back()) > 0);
    });
}
