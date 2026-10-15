#pragma once
// Small host-side implementations of the official VST3 interfaces. No SDK runtime.
#include "pluginterfaces/base/ipluginbase.h"
#include "pluginterfaces/base/ibstream.h"
#include "pluginterfaces/vst/ivstaudioprocessor.h"
#include "pluginterfaces/vst/ivsteditcontroller.h"
#include "pluginterfaces/vst/ivstevents.h"
#include "pluginterfaces/vst/ivsthostapplication.h"
#include "pluginterfaces/vst/ivstparameterchanges.h"
#include "pluginterfaces/vst/ivstprocesscontext.h"
#include "pluginterfaces/vst/ivstmidicontrollers.h"
#include <algorithm>
#include <array>
#include <atomic>
#include <map>
#include <string>
#include <variant>
#include <vector>

namespace sqrctl::vst3 {
using namespace Steinberg;
using namespace Steinberg::Vst;
inline bool equal(const TUID a, const TUID b) { return std::memcmp(a, b, 16) == 0; }
template<class T> struct Ptr {
    T* p{};
    Ptr() = default;
    Ptr(const Ptr&) = delete;
    ~Ptr() { reset(); }
    void reset() { if (p) p->release(); p = nullptr; }
    T* operator->() const { return p; }
    explicit operator bool() const { return p != nullptr; }
    template<class U> void query(U* from, const TUID iid) {
        reset(); if (from) from->queryInterface(iid, reinterpret_cast<void**>(&p));
    }
};
// Embedded objects have the lifetime of their owning plugin instance/process call.
#define SQR_VST_EMBEDDED(Interface) \
    uint32 PLUGIN_API addRef() override { return 1; } \
    uint32 PLUGIN_API release() override { return 1; } \
    tresult PLUGIN_API queryInterface(const TUID iid, void** obj) override { \
        *obj = nullptr; if (!equal(iid, Interface##_iid) && !equal(iid, FUnknown_iid)) return kNoInterface; \
        *obj = static_cast<Interface*>(this); return kResultOk; }

struct Attributes final : IAttributeList {
    std::atomic<uint32> refs{1};
    using Value = std::variant<int64, double, std::u16string, std::vector<char>>;
    std::map<std::string, Value> values;
    uint32 PLUGIN_API addRef() override { return ++refs; }
    uint32 PLUGIN_API release() override { auto n = --refs; if (!n) delete this; return n; }
    tresult PLUGIN_API queryInterface(const TUID iid, void** obj) override {
        *obj = nullptr; if (!equal(iid, IAttributeList_iid) && !equal(iid, FUnknown_iid)) return kNoInterface;
        *obj = static_cast<IAttributeList*>(this); addRef(); return kResultOk;
    }
    template<class T> tresult get(AttrID id, T& out) {
        auto it = values.find(id); if (it == values.end()) return kResultFalse;
        if (auto v = std::get_if<T>(&it->second)) { out = *v; return kResultOk; } return kResultFalse;
    }
    tresult PLUGIN_API setInt(AttrID id, int64 v) override { values[id] = v; return kResultOk; }
    tresult PLUGIN_API getInt(AttrID id, int64& v) override { return get(id, v); }
    tresult PLUGIN_API setFloat(AttrID id, double v) override { values[id] = v; return kResultOk; }
    tresult PLUGIN_API getFloat(AttrID id, double& v) override { return get(id, v); }
    tresult PLUGIN_API setString(AttrID id, const TChar* v) override { values[id] = std::u16string(v); return kResultOk; }
    tresult PLUGIN_API getString(AttrID id, TChar* v, uint32 bytes) override {
        std::u16string text; if (get(id, text) != kResultOk || bytes < 2) return kResultFalse;
        auto count = std::min(text.size(), size_t(bytes / 2 - 1)); std::copy_n(text.data(), count, v); v[count] = 0; return kResultOk;
    }
    tresult PLUGIN_API setBinary(AttrID id, const void* v, uint32 bytes) override {
        const auto* begin = static_cast<const char*>(v); values[id] = std::vector<char>(begin, begin + bytes); return kResultOk;
    }
    tresult PLUGIN_API getBinary(AttrID id, const void*& v, uint32& bytes) override {
        auto it = values.find(id); if (it == values.end()) return kResultFalse;
        auto data = std::get_if<std::vector<char>>(&it->second); if (!data) return kResultFalse;
        v = data->data(); bytes = uint32(data->size()); return kResultOk;
    }
};
struct Message final : IMessage {
    std::atomic<uint32> refs{1}; std::string id; Attributes* attributes = new Attributes;
    ~Message() { attributes->release(); }
    uint32 PLUGIN_API addRef() override { return ++refs; }
    uint32 PLUGIN_API release() override { auto n = --refs; if (!n) delete this; return n; }
    tresult PLUGIN_API queryInterface(const TUID iid, void** obj) override {
        *obj = nullptr; if (!equal(iid, IMessage_iid) && !equal(iid, FUnknown_iid)) return kNoInterface;
        *obj = static_cast<IMessage*>(this); addRef(); return kResultOk;
    }
    FIDString PLUGIN_API getMessageID() override { return id.c_str(); }
    void PLUGIN_API setMessageID(FIDString v) override { id = v ? v : ""; }
    IAttributeList* PLUGIN_API getAttributes() override { return attributes; }
};
struct Host final : IHostApplication {
    SQR_VST_EMBEDDED(IHostApplication)
    tresult PLUGIN_API getName(String128 name) override { std::copy_n(u"SQRCTL", 7, name); return kResultOk; }
    tresult PLUGIN_API createInstance(TUID cid, TUID iid, void** obj) override {
        *obj = nullptr;
        if (equal(cid, IMessage_iid) && equal(iid, IMessage_iid)) *obj = new Message;
        if (equal(cid, IAttributeList_iid) && equal(iid, IAttributeList_iid)) *obj = new Attributes;
        return *obj ? kResultOk : kNoInterface;
    }
};
struct Stream final : IBStream {
    SQR_VST_EMBEDDED(IBStream)
    std::vector<char> bytes; int64 position{};
    tresult PLUGIN_API read(void* data, int32 size, int32* readCount) override {
        if (size < 0 || position < 0 || size_t(position) > bytes.size()) return kInvalidArgument;
        auto n = std::min(size_t(size), bytes.size() - size_t(position));
        if (n) std::memcpy(data, bytes.data() + position, n);
        position += int64(n); if (readCount) *readCount = int32(n); return n == size_t(size) ? kResultOk : kResultFalse;
    }
    tresult PLUGIN_API write(void* data, int32 size, int32* written) override {
        if (size < 0 || position < 0 || position + size > 16 * 1024 * 1024) return kInvalidArgument;
        bytes.resize(std::max(bytes.size(), size_t(position + size)));
        if (size) std::memcpy(bytes.data() + position, data, size_t(size));
        position += size; if (written) *written = size; return kResultOk;
    }
    tresult PLUGIN_API seek(int64 offset, int32 mode, int64* result) override {
        auto p = offset + (mode == kIBSeekCur ? position : mode == kIBSeekEnd ? int64(bytes.size()) : 0);
        if (mode < kIBSeekSet || mode > kIBSeekEnd || p < 0 || p > 16 * 1024 * 1024) return kInvalidArgument;
        position = p; if (result) *result = p; return kResultOk;
    }
    tresult PLUGIN_API tell(int64* result) override { if (!result) return kInvalidArgument; *result = position; return kResultOk; }
};
struct Events final : IEventList {
    SQR_VST_EMBEDDED(IEventList)
    std::array<Steinberg::Vst::Event, 4096> events{}; int32 count{};
    int32 PLUGIN_API getEventCount() override { return count; }
    tresult PLUGIN_API getEvent(int32 index, Steinberg::Vst::Event& event) override {
        if (index < 0 || index >= count) return kInvalidArgument; event = events[size_t(index)]; return kResultOk;
    }
    tresult PLUGIN_API addEvent(Steinberg::Vst::Event& event) override {
        if (count == int32(events.size())) return kResultFalse; events[size_t(count++)] = event; return kResultOk;
    }
};
struct ParameterQueue final : IParamValueQueue {
    SQR_VST_EMBEDDED(IParamValueQueue)
    ParamID id{}; ParamValue value{}, authored{-1}; bool changed{};
    ParamID PLUGIN_API getParameterId() override { return id; }
    int32 PLUGIN_API getPointCount() override { return 1; }
    tresult PLUGIN_API getPoint(int32 index, int32& offset, ParamValue& v) override {
        if (index) return kInvalidArgument; offset = 0; v = value; return kResultOk;
    }
    tresult PLUGIN_API addPoint(int32, ParamValue v, int32& index) override { value = v; index = 0; return kResultOk; }
};
struct Parameters final : IParameterChanges {
    SQR_VST_EMBEDDED(IParameterChanges)
    std::vector<ParameterQueue> queues;
    std::vector<ParameterQueue*> changed;
    int32 count{};
    void init(const std::vector<ParamID>& ids) {
        queues.resize(ids.size()); changed.resize(ids.size());
        for (size_t i = 0; i < ids.size(); ++i) queues[i].id = ids[i];
    }
    void clear() { for (int32 i = 0; i < count; ++i) changed[size_t(i)]->changed = false; count = 0; }
    int32 PLUGIN_API getParameterCount() override { return count; }
    IParamValueQueue* PLUGIN_API getParameterData(int32 index) override {
        return index >= 0 && index < count ? changed[size_t(index)] : nullptr;
    }
    IParamValueQueue* PLUGIN_API addParameterData(const ParamID& id, int32& index) override {
        auto it = std::lower_bound(queues.begin(), queues.end(), id, [](const auto& q, auto key) { return q.id < key; });
        if (it == queues.end() || it->id != id) return nullptr;
        if (!it->changed) { it->changed = true; changed[size_t(count++)] = &*it; }
        index = int32(it - queues.begin()); return &*it;
    }
    void set(ParamID id, ParamValue value) {
        int32 index{}; if (auto q = addParameterData(id, index)) q->addPoint(0, value, index);
    }
    void author(ParamID id, ParamValue value) {
        auto it = std::lower_bound(queues.begin(), queues.end(), id, [](const auto& q, auto key) { return q.id < key; });
        if (it != queues.end() && it->id == id && it->authored != value) { it->authored = value; set(id, value); }
    }
};
}
