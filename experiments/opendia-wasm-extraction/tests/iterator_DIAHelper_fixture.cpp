// Test-only fixture resembling an alternate upstream OpenMS iterator-based
// implementation. Not compiled into the production experiment or GUI.
namespace OpenMS::DIAHelpers {
void adjustExtractionWindow(double& right, double& left, const double& width, const bool& ppm)
{
  OPENMS_PRECONDITION(width > 0, "positive window");
  if (ppm) { left -= left * width / 2e6; right += right * width / 2e6; }
  else { left -= width / 2.0; right += width / 2.0; }
  if (left < 0) left = 0;
}

void integrateWindow_(const OpenSwath::SpectrumPtr& spectrum,
  double& mz, double& im, double& intensity,
  const RangeMZ& mz_range, const RangeMobility& im_range, bool centroided)
{
  OPENMS_PRECONDITION(spectrum != nullptr, "spectrum");
  OPENMS_PRECONDITION(spectrum->getMZArray() != nullptr, "mz");
  OPENMS_PRECONDITION(spectrum->getMZArray()->data.size() == spectrum->getIntensityArray()->data.size(), "length");
  OPENMS_PRECONDITION(!centroided, "not centroided");
  if (spectrum->getMZArray()->data.empty()) return;
  if (!im_range.isEmpty() && spectrum->getDriftTimeArray() == nullptr)
    throw Exception::MissingInformation(__FILE__, __LINE__, OPENMS_PRETTY_FUNCTION, "missing IM");
  auto mz_end = spectrum->getMZArray()->data.end();
  auto int_it = spectrum->getIntensityArray()->data.begin();
  auto mz_it = std::lower_bound(spectrum->getMZArray()->data.begin(), mz_end, mz_range.getMin());
  auto offset = std::distance(spectrum->getMZArray()->data.begin(), mz_it);
  std::advance(int_it, offset);
  if (!im_range.isEmpty()) {
    auto im_it = spectrum->getDriftTimeArray()->data.begin();
    std::advance(im_it, offset);
    while (mz_it != mz_end && *mz_it < mz_range.getMax()) {
      if (im_range.contains(*im_it)) {
        intensity += *int_it;
        im += *int_it * *im_it;
        mz += *int_it * *mz_it;
      }
      ++mz_it; ++im_it; ++int_it;
    }
  } else {
    while (mz_it != mz_end && *mz_it < mz_range.getMax()) {
      intensity += *int_it;
      mz += *int_it * *mz_it;
      ++mz_it; ++int_it;
    }
  }
}
} // namespace OpenMS::DIAHelpers
