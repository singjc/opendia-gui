// Extraction-kernel WASM feasibility SPIKE.
// The scientific routines are generated verbatim from OpenMS/DIAHelper.cpp.
// These minimal data-access shims are for pilot compilation only; they do not
// constitute a full OpenMS build or a production OpenDIA execution mode.
#include <algorithm>
#include <cmath>
#include <cstddef>
#include <functional>
#include <iostream>
#include <memory>
#include <stdexcept>
#include <vector>

#define OPENMS_PRECONDITION(condition, message) do { if (!(condition)) throw std::invalid_argument("OpenMS extraction precondition failed"); } while (false)
#define OPENMS_LOG_WARN std::cerr
#define OPENMS_PRETTY_FUNCTION __func__

namespace OpenSwath {
struct DataArray { std::vector<double> data; };
struct Spectrum {
    std::shared_ptr<DataArray> mz, intensity, mobility;
    auto getMZArray() const { return mz; }
    auto getIntensityArray() const { return intensity; }
    auto getDriftTimeArray() const { return mobility; }
};
using SpectrumPtr = std::shared_ptr<Spectrum>;
}
namespace OpenMS {
struct RangeMZ {
    double a, b;
    double getMin() const { return a; }
    double getMax() const { return b; }
};
struct RangeMobility {
    double a, b;
    bool enabled;
    bool isEmpty() const { return !enabled; }
    double getMin() const { return a; }
    double getMax() const { return b; }
    bool contains(double x) const { return x >= a && x <= b; }
};
namespace Exception {
struct NotImplemented : std::runtime_error {
    NotImplemented(const char*, int, const char*) : std::runtime_error("centroid integration unsupported") {}
};
struct MissingInformation : std::runtime_error {
    MissingInformation(const char*, int, const char*, const char*) : std::runtime_error("mobility information unavailable") {}
};
}
}

#include "generated/extraction_functions.inc"

// Plain C ABI avoids writing a duplicate JS implementation of the scientific algorithm.
// output: [raw summed intensity, raw intensity-weighted mz sum, raw IM sum (or -1)].
extern "C" int od_integrate(const double* mz, const double* intensity, const double* mobility,
                             int count, double mz_min, double mz_max,
                             int mobility_enabled, double im_min, double im_max,
                             double* output) {
    if (!output || count < 0 || count > 10000000 ||
        !std::isfinite(mz_min) || !std::isfinite(mz_max) ||
        (mobility_enabled && (!std::isfinite(im_min) || !std::isfinite(im_max))) || mz_min > mz_max ||
        (count && (!mz || !intensity || (mobility_enabled && !mobility))) ||
        (mobility_enabled && im_min > im_max)) return 1;
    for (int i=0; i<count; ++i) {
        if (!std::isfinite(mz[i]) || !std::isfinite(intensity[i]) ||
            (mobility_enabled && !std::isfinite(mobility[i])) ||
            (i && mz[i] < mz[i-1])) return 1;
    }
    try {
        auto s = std::make_shared<OpenSwath::Spectrum>();
        s->mz = std::make_shared<OpenSwath::DataArray>();
        s->intensity = std::make_shared<OpenSwath::DataArray>();
        if (count) {
            s->mz->data.assign(mz, mz + count);
            s->intensity->data.assign(intensity, intensity + count);
        }
        if (mobility_enabled) {
            s->mobility = std::make_shared<OpenSwath::DataArray>();
            if (count) s->mobility->data.assign(mobility, mobility + count);
        }
        // Iterator-based OpenMS accumulates into im; pointer-based OpenMS
        // overwrites im. Both require an initial zero for IM-weighted sums.
        output[0] = 0; output[1] = 0; output[2] = mobility_enabled ? 0.0 : -1.0;
        OpenMS::DIAHelpers::integrateWindow_(s, output[1], output[2], output[0],
                     {mz_min, mz_max}, {im_min, im_max, mobility_enabled != 0}, false);
        return 0;
    } catch (...) { return 2; }
}

extern "C" int od_adjust_window(double* right, double* left, double width, int ppm) {
    if (!right || !left || !std::isfinite(*right) || !std::isfinite(*left) ||
        !std::isfinite(width) || width <= 0) return 1;
    try {
        OpenMS::DIAHelpers::adjustExtractionWindow(*right, *left, width, ppm != 0);
        return 0;
    } catch (...) { return 2; }
}
