// OpenDIA read-only pre-analysis mzML inspector. All measurements come from OpenMS.
// Only indexed mzML is supported by this on-disc random-access implementation.
#include <OpenMS/KERNEL/OnDiscMSExperiment.h>
#include <algorithm>
#include <cctype>
#include <cmath>
#include <cstdint>
#include <iomanip>
#include <iostream>
#include <limits>
#include <set>
#include <utility>
#include <sstream>
#include <stdexcept>
#include <string>
#include <vector>

namespace {
std::string quote(const std::string& text)
{
  std::ostringstream out;
  out << '"';
  for (const unsigned char c : text)
  {
    if (c == '"' || c == '\\') { out << '\\' << c; }
    else if (c >= 0x20 && c < 0x7f) { out << c; }
    else if (c < 0x20) { out << "\\u" << std::hex << std::setfill('0') << std::setw(4) << int(c) << std::dec; }
    else { out << c; }
  }
  out << '"';
  return out.str();
}
double finite(double value) { return std::isfinite(value) ? value : 0.; }
struct Peak { double mz, intensity; };
std::vector<Peak> topPeaks(const OpenMS::MSSpectrum& spectrum, const std::size_t limit)
{
  // Keep a min-heap of the most intense source peaks; O(scan peaks log limit).
  const auto minHeap=[](const Peak& a,const Peak& b){return a.intensity>b.intensity;};
  std::vector<Peak> peaks;
  peaks.reserve(std::min(spectrum.size(),limit));
  for (const auto& peak : spectrum)
  {
    const double mz=peak.getMZ(), intensity=peak.getIntensity();
    if (!std::isfinite(mz)||!std::isfinite(intensity)||intensity<=0) continue;
    if (peaks.size()<limit)
    {
      peaks.push_back({mz,intensity});
      std::push_heap(peaks.begin(),peaks.end(),minHeap);
    }
    else if (intensity>peaks.front().intensity)
    {
      std::pop_heap(peaks.begin(),peaks.end(),minHeap);
      peaks.back()={mz,intensity};
      std::push_heap(peaks.begin(),peaks.end(),minHeap);
    }
  }
  std::sort(peaks.begin(),peaks.end(),[](auto& a,auto& b){return a.mz<b.mz;});
  return peaks;
}
void printPeaks(const std::vector<Peak>& peaks)
{
  std::cout << '[';
  for (std::size_t i=0;i<peaks.size();++i)
  {
    if (i) std::cout << ',';
    std::cout << '[' << finite(peaks[i].mz) << ',' << finite(peaks[i].intensity) << ']';
  }
  std::cout << ']';
}
void overview(OpenMS::OnDiscMSExperiment& experiment)
{
  const auto meta=experiment.getMetaData();
  if (!meta) throw std::runtime_error("Indexed mzML metadata unavailable");
  const std::size_t total=experiment.getNrSpectra();
  std::vector<std::size_t> ms1;
  ms1.reserve(std::min(total,std::size_t(200000)));
  std::size_t isolationEventCount=0,ms2=0,other=0,ms1Ms2Groups=0;
  bool afterMs1=false,groupHasMs2=false;
  // Intervals bounded by consecutive MS1 scans with at least one intervening MS2.
  // This is an MS1-anchored acquisition-cycle estimate, not vendor cycle metadata.
  double previousMs1RT=std::numeric_limits<double>::quiet_NaN();
  long double cycleRTSum=0.;
  std::size_t cycleRTIntervals=0;
  // ponytail: bound distinct-window memory; beyond 8192 report a lower bound, not a false exact count.
  constexpr std::size_t maxDistinctWindows=8192;
  std::set<std::pair<double,double>> distinctWindows;
  bool windowsExact=true;
  double first=std::numeric_limits<double>::infinity(),last=-first;
  for (std::size_t i=0;i<total;++i)
  {
    const auto& scan=(*meta)[i];
    if (scan.getMSLevel()==1)
    {
      if (groupHasMs2)
      {
        ++ms1Ms2Groups;
        const double rt=scan.getRT();
        const double delta=rt-previousMs1RT;
        if (std::isfinite(previousMs1RT) && std::isfinite(rt) && delta>0)
        {
          cycleRTSum+=delta;
          ++cycleRTIntervals;
        }
      }
      previousMs1RT=scan.getRT();
      afterMs1=true;groupHasMs2=false;
      ms1.push_back(i);
    }
    else if (scan.getMSLevel()==2)
    {
      ++ms2;
      if (afterMs1)groupHasMs2=true;
      // MS2 isolation offsets are measured mzML metadata (Da), not inferred
      // from the precursor m/z or the XIC. Missing widths stay unavailable.
      for (const auto& precursor : scan.getPrecursors())
      {
        const double center=precursor.getMZ();
        const double low=center-precursor.getIsolationWindowLowerOffset();
        const double high=center+precursor.getIsolationWindowUpperOffset();
        if (std::isfinite(scan.getRT()) && std::isfinite(low) &&
            std::isfinite(high) && low>0 && high>low &&
            precursor.getIsolationWindowLowerOffset()>0 &&
            precursor.getIsolationWindowUpperOffset()>0)
        {
          ++isolationEventCount;
          if (distinctWindows.size()<maxDistinctWindows || distinctWindows.count({low,high}))
            distinctWindows.emplace(low,high);
          else windowsExact=false;
        }
      }
    }
    else ++other;
    const double rt=scan.getRT();
    if (std::isfinite(rt)) { first=std::min(first,rt); last=std::max(last,rt); }
  }
  if (groupHasMs2)++ms1Ms2Groups;
  // Sample at most 320 measured MS1 spectra across the complete file, never interpolate or invent peaks.
  const std::size_t sampleCount=std::min(ms1.size(),std::size_t(320));
  std::cout << "{\"totalSpectra\":" << total << ",\"ms1Spectra\":" << ms1.size()
            << ",\"ms2Spectra\":" << ms2 << ",\"otherSpectra\":" << other
            << ",\"rtStart\":" << (std::isfinite(first)?first:0)
            << ",\"rtEnd\":" << (std::isfinite(last)?last:0)
            << ",\"sampledMs1\":" << sampleCount
            << ",\"ms1Ms2Groups\":" << ms1Ms2Groups
            << ",\"averageMs1CycleTime\":";
  if (cycleRTIntervals) std::cout << std::setprecision(10)
                                   << static_cast<double>(cycleRTSum/cycleRTIntervals);
  else std::cout << "null";
  std::cout << ",\"ms1CycleIntervals\":" << cycleRTIntervals
            << ",\"distinctIsolationWindows\":" << distinctWindows.size()
            << ",\"distinctWindowsExact\":" << (windowsExact?"true":"false")
            << ",\"mapPoints\":[";
  bool firstPoint=true;
  for (std::size_t j=0;j<sampleCount;++j)
  {
    const std::size_t id=ms1[(j*(ms1.size()-1))/std::max(std::size_t(1),sampleCount-1)];
    const auto spectrum=experiment.getSpectrum(id);
    for (const auto& peak : topPeaks(spectrum,16))
    {
      if (!firstPoint) std::cout << ',';
      firstPoint=false;
      std::cout << '[' << finite(spectrum.getRT()) << ',' << peak.mz << ',' << peak.intensity << ',' << id << ']';
    }
  }
  // Sample original MS2 fragment spectra independently of MS1 and isolation-event metadata.
  // At most 320 source spectra x 16 source peaks are decoded for this overview.
  const std::size_t sampleMs2Count=std::min(ms2,std::size_t(320));
  std::cout << "],\"sampledMs2\":" << sampleMs2Count << ",\"ms2MapPoints\":[";
  bool firstMs2Point=true;
  std::size_t ms2Ordinal=0,nextSample=0;
  for(std::size_t id=0;id<total && nextSample<sampleMs2Count;++id)
  {
    if((*meta)[id].getMSLevel()!=2)continue;
    const std::size_t sampleOrdinal=(nextSample*(ms2-1))/std::max(std::size_t(1),sampleMs2Count-1);
    if(ms2Ordinal==sampleOrdinal)
    {
      const auto scan=experiment.getSpectrum(id);
      for(const auto& peak : topPeaks(scan,16))
      {
        if(!firstMs2Point)std::cout << ',';
        firstMs2Point=false;
        std::cout << '[' << finite(scan.getRT()) << ',' << peak.mz << ',' << peak.intensity << ',' << id << ']';
      }
      ++nextSample;
    }
    ++ms2Ordinal;
  }
  // Representative *measured events*, not continuous isolation coverage.
  // Preserve adjacent MS2 windows in short blocks from across the acquisition.
  // The second metadata-only pass avoids storing every event in memory.
  constexpr std::size_t groups=80, perGroup=30;
  const std::size_t retained=std::min(isolationEventCount,groups*perGroup);
  std::vector<std::size_t> positions;
  positions.reserve(retained);
  for (std::size_t j=0;j<retained;++j)
  {
    const std::size_t block=j/perGroup,within=j%perGroup;
    positions.push_back(isolationEventCount<=retained?j:
      std::min(isolationEventCount-1,block*((isolationEventCount-perGroup)/(groups-1))+within));
  }
  std::cout << "],\"isolationEventCount\":" << isolationEventCount
            << ",\"sampledIsolationEvents\":" << retained
            << ",\"isolationEvents\":[";
  std::size_t seen=0,next=0;
  for (std::size_t id=0;id<total && next<positions.size();++id)
  {
    const auto& scan=(*meta)[id];
    if (scan.getMSLevel()!=2)continue;
    for (const auto& precursor : scan.getPrecursors())
    {
      const double center=precursor.getMZ();
      const double low=center-precursor.getIsolationWindowLowerOffset();
      const double high=center+precursor.getIsolationWindowUpperOffset();
      if (!std::isfinite(scan.getRT()) || !std::isfinite(low) ||
          !std::isfinite(high) || low<=0 || high<=low ||
          precursor.getIsolationWindowLowerOffset()<=0 ||
          precursor.getIsolationWindowUpperOffset()<=0)continue;
      if (seen==positions[next])
      {
        if(next)std::cout << ',';
        std::cout << '[' << finite(scan.getRT()) << ',' << finite(low) << ','
                  << finite(high) << ',' << id << ']';
        ++next;
      }
      ++seen;
      if(next==positions.size())break;
    }
  }
  std::cout << "]}";
}
// Read *every* recorded isolation event in an MS1-anchored acquisition group.
// Unlike the full-run overview this is not sampled; exceptionally large groups
// report explicit truncation instead of silently suggesting complete geometry.
void acquisitionScheme(OpenMS::OnDiscMSExperiment& experiment, const std::size_t scanIndex,
                       const std::size_t before, const std::size_t after)
{
  const auto meta=experiment.getMetaData();
  if(!meta)throw std::runtime_error("Indexed mzML metadata unavailable");
  const auto total=experiment.getNrSpectra();
  if(scanIndex>=total)throw std::runtime_error("Scan index outside file");
  if(before>2||after>2)throw std::runtime_error("Neighbourhood must be at most two groups each way");
  std::vector<std::size_t> starts;
  for(std::size_t i=0;i<total;++i)if((*meta)[i].getMSLevel()==1)starts.push_back(i);
  if(starts.empty())throw std::runtime_error("No MS1 scans; cannot define MS1-anchored acquisition groups");
  const auto upper=std::upper_bound(starts.begin(),starts.end(),scanIndex);
  if(upper==starts.begin())throw std::runtime_error("Selected scan precedes first MS1 group");
  const auto group=std::size_t((upper-starts.begin())-1);
  const std::size_t begin=group>before?group-before:0;
  const std::size_t end=std::min(starts.size()-1,group+after);
  constexpr std::size_t maxReturned=4096;
  std::size_t validEvents=0,returned=0;
  std::ostringstream windows;
  windows << std::setprecision(12);
  windows << '[';
  for(std::size_t g=begin;g<=end;++g)
  {
    const std::size_t last=(g+1<starts.size()?starts[g+1]:total);
    for(std::size_t id=starts[g];id<last;++id)
    {
      const auto& scan=(*meta)[id];
      if(scan.getMSLevel()!=2)continue;
      for(const auto& precursor:scan.getPrecursors())
      {
        const double lowerOffset=precursor.getIsolationWindowLowerOffset();
        const double upperOffset=precursor.getIsolationWindowUpperOffset();
        const double lo=precursor.getMZ()-lowerOffset,hi=precursor.getMZ()+upperOffset;
        if(!std::isfinite(scan.getRT())||!std::isfinite(lo)||!std::isfinite(hi)||
           !(lo>0&&hi>lo&&lowerOffset>0&&upperOffset>0))continue;
        ++validEvents;
        if(returned==maxReturned)continue;
        if(returned++)windows << ',';
        windows << "{\"scanIndex\":" << id << ",\"rt\":" << scan.getRT()
                << ",\"low\":" << lo << ",\"high\":" << hi
                << ",\"groupIndex\":" << g << '}';
      }
    }
  }
  windows << ']';
  std::cout << "{\"groupIndex\":" << group
            << ",\"groupCount\":" << starts.size()
            << ",\"groupStartScan\":" << starts[group]
            << ",\"previousGroupStart\":";
  if(group>0)std::cout << starts[group-1];else std::cout << "null";
  std::cout << ",\"nextGroupStart\":";
  if(group+1<starts.size())std::cout << starts[group+1];else std::cout << "null";
  std::cout << ",\"neighbourhoodStart\":" << begin
            << ",\"neighbourhoodEnd\":" << end
            << ",\"totalIsolationEvents\":" << validEvents
            << ",\"truncated\":" << (validEvents>maxReturned?"true":"false")
            << ",\"events\":" << windows.str() << '}';
}
void spectrum(OpenMS::OnDiscMSExperiment& experiment, std::size_t id)
{
  if(id>=experiment.getNrSpectra())throw std::runtime_error("Scan index outside file");
  const auto scan=experiment.getSpectrum(id);
  const auto peaks=topPeaks(scan,1500);
  std::cout << "{\"scanIndex\":" << id << ",\"nativeId\":" << quote(scan.getNativeID())
            << ",\"msLevel\":" << scan.getMSLevel() << ",\"rt\":" << finite(scan.getRT())
            << ",\"totalPeaks\":" << scan.size() << ",\"displayPeaks\":" << peaks.size()
            << ",\"precursorMz\":";
  if(scan.getPrecursors().empty())std::cout << "null";
  else std::cout << finite(scan.getPrecursors()[0].getMZ());
  std::cout << ",\"peaks\":";
  printPeaks(peaks);
  std::cout << '}';
}
} // namespace
int main(int argc,char** argv)
{
  try
  {
    if (argc<3 || argc>6) throw std::runtime_error("Usage: OpenDIARawExplorer overview|spectrum|scheme file.mzML [scan_index] [before after]");
    const std::string mode=argv[1],file=argv[2];
    // Match the worker's case-insensitive mzML extension policy.
    std::string lowered=file;
    std::transform(lowered.begin(),lowered.end(),lowered.begin(),[](unsigned char c){return std::tolower(c);});
    if (lowered.size()<5||lowered.substr(lowered.size()-5)!=".mzml")
      throw std::runtime_error("Only indexed .mzML input is supported in this milestone");
    OpenMS::OnDiscMSExperiment experiment;
    if (!experiment.openFile(file))throw std::runtime_error("Expected an indexed mzML file; convert to indexed mzML first");
    std::cout << std::setprecision(12);
    if(mode=="overview"&&argc==3)overview(experiment);
    else if(mode=="spectrum"&&argc==4)
    {
      const std::string raw=argv[3];
      if (raw.empty()||raw.find_first_not_of("0123456789")!=std::string::npos)
        throw std::runtime_error("Invalid scan index");
      spectrum(experiment,static_cast<std::size_t>(std::stoull(raw)));
    }
    else if(mode=="scheme"&&argc==6)
    {
      for(int j=3;j<6;++j)
      {
        const std::string raw=argv[j];
        if(raw.empty()||raw.find_first_not_of("0123456789")!=std::string::npos)
          throw std::runtime_error("Invalid acquisition-scheme selection");
      }
      acquisitionScheme(experiment,static_cast<std::size_t>(std::stoull(argv[3])),
                        static_cast<std::size_t>(std::stoull(argv[4])),
                        static_cast<std::size_t>(std::stoull(argv[5])));
    }
    else throw std::runtime_error("Unknown raw explorer operation");
    return 0;
  }
  catch(const std::exception& e){std::cerr << "OpenDIA Raw Explorer: " << e.what() << '\n';return 2;}
}
