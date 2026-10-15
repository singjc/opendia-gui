// v13.37G: native C++ reference to compare complete original peak arrays with WASM.
// Indexed mzML small fixtures only; no changes to the production Raw Explorer.
#include <OpenMS/KERNEL/OnDiscMSExperiment.h>
#include <cmath>
#include <cctype>
#include <cstdint>
#include <filesystem>
#include <iomanip>
#include <iostream>
#include <stdexcept>
#include <string>

namespace {
std::string quote(const std::string& s)
{
  std::string result = "\"";
  const char hex[] = "0123456789abcdef";
  for (unsigned char c : s)
  {
    if (c == '"' || c == '\\') { result += '\\'; result += char(c); }
    else if (c < 32) { result += "\\u00"; result += hex[c >> 4]; result += hex[c & 15]; }
    else result += char(c);
  }
  return result + '"';
}
std::size_t bounded(const std::string& raw, std::size_t cap)
{
  if (raw.empty()) throw std::runtime_error("Invalid bound");
  for (unsigned char ch : raw) if (!std::isdigit(ch)) throw std::runtime_error("Bound must be digits");
  const auto value = std::stoull(raw);
  if (value < 1 || value > cap) throw std::runtime_error("Bound exceeds experimental cap");
  return static_cast<std::size_t>(value);
}
} // namespace

int main(int argc, char** argv)
{
  try
  {
    if (argc != 7 || std::string(argv[1]) != "--input" ||
        std::string(argv[3]) != "--max-scans" || std::string(argv[5]) != "--max-peaks")
      throw std::runtime_error("Usage: OpenDIASpectralParityReference --input indexed.mzML --max-scans 32 --max-peaks 200000");
    const auto input = std::filesystem::canonical(argv[2]);
    if (!std::filesystem::is_regular_file(input) || input.extension() != ".mzML")
      throw std::runtime_error("Expected a regular indexed .mzML file");
    const auto scanLimit = bounded(argv[4], 256);
    const auto peakLimit = bounded(argv[6], 1000000);
    OpenMS::OnDiscMSExperiment experiment;
    if (!experiment.openFile(input.string())) throw std::runtime_error("Input must be indexed mzML");
    const auto scans = experiment.getNrSpectra();
    if (scans < 1 || scans > scanLimit) throw std::runtime_error("Too many or no scans for the small-fixture parity gate");
    std::size_t total = 0;
    // Verify the aggregate peak limit BEFORE writing any JSON or silently truncating.
    for (std::size_t i = 0; i < scans; ++i)
    {
      const auto s = experiment.getSpectrum(i);
      if (s.size() > peakLimit - total) throw std::runtime_error("Full-array peak limit exceeded");
      total += s.size();
    }
    std::cout << std::setprecision(17);
    std::cout << "{\"format\":\"opendia_spectral_array_v1\",\"backend\":\"native_openms\",\"input\":"
              << quote(input.string()) << ",\"inputBytes\":" << std::filesystem::file_size(input)
              << ",\"totalSpectra\":" << scans << ",\"totalPeaks\":" << total << ",\"spectra\":[";
    for (std::size_t i = 0; i < scans; ++i)
    {
      auto scan = experiment.getSpectrum(i);
      if (!std::isfinite(scan.getRT())) throw std::runtime_error("Non-finite RT");
      if (i) std::cout << ',';
      std::cout << "{\"index\":" << i << ",\"nativeId\":" << quote(scan.getNativeID())
                << ",\"msLevel\":" << scan.getMSLevel() << ",\"rt\":" << scan.getRT()
                << ",\"peakCount\":" << scan.size() << ",\"mz\":[";
      for (std::size_t j = 0; j < scan.size(); ++j)
      {
        const double v = scan[j].getMZ();
        if (!std::isfinite(v)) throw std::runtime_error("Non-finite m/z");
        if (j) std::cout << ',';
        std::cout << v;
      }
      std::cout << "],\"intensity\":[";
      for (std::size_t j = 0; j < scan.size(); ++j)
      {
        const double v = scan[j].getIntensity();
        if (!std::isfinite(v)) throw std::runtime_error("Non-finite intensity");
        if (j) std::cout << ',';
        std::cout << v;
      }
      std::cout << "]}";
    }
    std::cout << "]}\n";
    return 0;
  }
  catch (const std::exception& e)
  {
    std::cerr << "OPENMS_NATIVE_SPECTRAL_PARITY_FAIL: " << e.what() << '\n';
    return 2;
  }
}
