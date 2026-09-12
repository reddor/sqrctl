#include "sqrctl/render.hpp"
#include <map>
#include <stdexcept>
#include <tuple>

namespace sqrctl {
ProgramAnalysis analyze_program(const Program& program, bool instrument, uint32_t voices, bool share_work) {
    ProgramAnalysis result;
    result.uniform.resize(program.ops.size());
    result.coefficient_slots.assign(program.ops.size(), -1);
    std::map<std::tuple<Kernel, int32_t, int32_t>, uint32_t> groups;
    for (uint32_t i = 0; i < program.ops.size(); ++i) {
        const auto& op = program.ops[i];
        for (auto input : op.in)
            if (input < -1 || input >= int64_t(i))
                throw std::runtime_error("Invalid analysis dependency");
        auto uniform = [&](int32_t input) { return input < 0 || result.uniform[size_t(input)]; };
        bool common = !instrument;
        if (instrument) {
            switch (op.kernel) {
            case Kernel::parameter:
            case Kernel::constant:
            case Kernel::external:
            case Kernel::audio_input:
                common = true;
                break;
            case Kernel::add:
            case Kernel::multiply:
            case Kernel::clip:
                common = uniform(op.in[0]) && uniform(op.in[1]);
                break;
            default:
                // Even a constant-driven oscillator/envelope/filter has note-local history.
                common = false;
                break;
            }
        }
        result.uniform[i] = uint8_t(common);
        if (op.kernel != Kernel::parameter) {
            if (share_work && instrument && common)
                result.shared_calls.push_back(i);
            else
                result.calls.push_back(i);
        }
        if (share_work && (op.kernel == Kernel::filter || op.kernel == Kernel::svf) && uniform(op.in[1]) &&
            (op.kernel != Kernel::svf || uniform(op.in[2]))) {
            const auto key = std::tuple(op.kernel, op.in[1], op.kernel == Kernel::svf ? op.in[2] : -1);
            const auto [it, inserted] = groups.emplace(key, uint32_t(result.coefficients.size()));
            if (inserted)
                result.coefficients.push_back({op.kernel, std::get<1>(key), std::get<2>(key), 0});
            ++result.coefficients[it->second].uses;
            result.coefficient_slots[i] = int32_t(it->second);
        }
    }
    // A single filter in a single execution gains nothing from an extra coefficient buffer.
    std::vector<int32_t> remap(result.coefficients.size(), -1);
    std::vector<CoefficientSpec> retained;
    for (size_t i = 0; i < result.coefficients.size(); ++i)
        if ((instrument && voices > 1) || result.coefficients[i].uses > 1) {
            remap[i] = int32_t(retained.size());
            retained.push_back(result.coefficients[i]);
        }
    for (auto& slot : result.coefficient_slots)
        if (slot >= 0)
            slot = remap[size_t(slot)];
    result.coefficients = std::move(retained);
    return result;
}
} // namespace sqrctl
