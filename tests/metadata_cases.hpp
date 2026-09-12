namespace {
Json metadata_set(std::string id, std::string key, Json value) {
    return {{"op", "node.metadata.set"}, {"id", id}, {"key", key}, {"value", value}};
}
void metadata_tests() {
    test("node metadata persists and subscription patches preserve independent keys", [] {
        Engine e;
        auto create = node("osc", "oscillator");
        create["metadata"] = {{"org.example.editor", {{"position", {12, 34}}, {"colour", "blue"}}}};
        edit(e, Json::array({create, node("out", "audio.output"), wire("a", "osc", "out", "out", "in")}));
        render(*e.renderer(), 9);
        const auto bytes = e.plan_bytes();
        const auto revision = e.renderer()->active_revision();
        e.submit("watch", request("subscribe", {{"target", {{"kind", "node"}, {"id", "osc"}}}}));
        Json event, projection;
        while (e.poll("watch", event))
            if (event.value("event", "") == "state.snapshot")
                projection = event.at("document");
        CHECK(!projection.is_null());
        edit(e, Json::array({metadata_set("osc", "org.example.editor", {{"position", {100, 200}}}),
                             metadata_set("osc", "tablet/layout~v1", Json::array({1, "two", nullptr})),
                             metadata_set("osc", "nullable", nullptr)}));
        bool changed = false;
        while (e.poll("watch", event))
            if (event.value("event", "") == "state.changed") {
                projection = projection.patch(event.at("patch"));
                changed = true;
            }
        CHECK(changed);
        CHECK(projection["nodes"]["osc"]["metadata"] == e.document().nodes.at("osc").metadata);
        CHECK(e.plan_bytes() == bytes);
        render(*e.renderer(), 13);
        CHECK(e.renderer()->active_revision() == revision);
        const auto saved = e.document().json();
        CHECK(Document::from_json(saved).json() == saved);
        Engine loaded;
        call(loaded, "document.load", {{"document", saved}});
        CHECK(loaded.document().nodes.at("osc").metadata == e.document().nodes.at("osc").metadata);
        edit(e, Json::array({{{"op", "node.metadata.delete"}, {"id", "osc"}, {"key", "nullable"}}}));
        CHECK(!e.document().nodes.at("osc").metadata.contains("nullable"));
        CHECK(e.document().nodes.at("osc").metadata.contains("tablet/layout~v1"));
        auto legacy = saved;
        for (auto& n : legacy["nodes"])
            n.erase("metadata");
        CHECK(Document::from_json(legacy).nodes.at("osc").metadata == Json::object());
    });
    test("metadata edits relay through master without replacing either render plan", [] {
        Engine master, slave({48000, true, true});
        edit(master, basic());
        slave.connect_upstream();
        pump(master, slave);
        render(*master.renderer(), 1);
        render(*slave.renderer(), 1);
        const auto master_revision = master.renderer()->active_revision();
        const auto slave_revision = slave.renderer()->active_revision();
        const auto master_plan = master.plan_bytes(), slave_plan = slave.plan_bytes();
        auto request_message = request(
            "transaction", {{"operations", Json::array({metadata_set("osc", "tablet", {{"x", 42}})})}});
        slave.submit("tablet", request_message);
        pump(master, slave);
        Json response;
        bool acknowledged = false;
        while (slave.poll("tablet", response))
            if (response.value("requestId", "") == request_message.at("requestId").get<std::string>()) {
                CHECK(response.at("ok"));
                acknowledged = true;
            }
        CHECK(acknowledged);
        call(master, "transaction",
             {{"operations", Json::array({metadata_set("osc", "desktop", {{"collapsed", true}})})}},
             "desktop");
        pump(master, slave);
        CHECK(master.document().json() == slave.document().json());
        CHECK(slave.document().nodes.at("osc").metadata.size() == 2);
        CHECK(master.plan_bytes() == master_plan && slave.plan_bytes() == slave_plan);
        render(*master.renderer(), 8);
        render(*slave.renderer(), 8);
        CHECK(master.renderer()->active_revision() == master_revision);
        CHECK(slave.renderer()->active_revision() == slave_revision);
        slave.disconnect_upstream();
        slave.connect_upstream();
        pump(master, slave);
        CHECK(master.document().json() == slave.document().json());
    });
    test("metadata validates atomically and works with parameter edits and device nodes", [] {
        Engine e({48000, false});
        edit(e, Json::array({node("value", "constant", {{"value", {0}}}), node("midi", "midi.input")}));
        Json runtime;
        while (e.poll("@runtime", runtime)) {
        }
        edit(e, Json::array({metadata_set("midi", "editor", {{"x", 3}})}));
        CHECK(!e.poll("@runtime", runtime));
        CHECK(!e.document().nodes.at("midi").data.contains("owner"));
        const auto before = e.document().json();
        call(e, "transaction",
             {{"operations", Json::array({metadata_set("value", "ok", 1),
                                          metadata_set("midi", "huge", std::string(65536, 'a'))})}},
             "test", false);
        CHECK(e.document().json() == before);
        for (const auto& key : {std::string(), std::string(257, 'a')})
            call(e, "transaction", {{"operations", Json::array({metadata_set("value", key, 1)})}}, "test",
                 false);
        auto invalid = node("bad", "constant");
        invalid["metadata"] = Json::array();
        call(e, "transaction", {{"operations", Json::array({invalid})}}, "test", false);
        CHECK(e.document().json() == before);
        edit(e, Json::array(
                    {metadata_set("value", "editor", false),
                     {{"op", "parameter.set"}, {"nodeId", "value"}, {"portId", "value"}, {"values", {.2}}}}));
        CHECK(e.poll("@runtime", runtime));
        CHECK(runtime.at("event") == "runtime.event");
        CHECK(!e.poll("@runtime", runtime));
        CHECK(e.document().nodes.at("value").parameters["value"] == Json({.2}));
        CHECK(e.document().nodes.at("value").metadata["editor"] == false);
    });
}
} // namespace
