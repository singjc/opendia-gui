#include <cassert>
#include <cmath>
#include <iomanip>
#include <iostream>
extern "C" int od_integrate(const double*, const double*, const double*, int, double, double, int, double, double, double*);
extern "C" int od_adjust_window(double*, double*, double, int);
static void near(double a, double b) { assert(std::abs(a-b) < 1e-9 * (1 + std::abs(b))); }
int main() {
    const double mz[]  = {100, 100.1, 100.2, 100.3, 100.4};
    const double ints[]= {10, 20, 30, 40, 50};
    const double ims[] = {0.7, 0.8, 1.0, 1.2, 1.4};
    double out[3];
    // m/z interval is half-open; endpoint 100.4 is excluded.
    assert(od_integrate(mz, ints, nullptr, 5, 100.1, 100.4, 0, 0, 0, out)==0);
    near(out[0],90); near(out[1],20*100.1+30*100.2+40*100.3); near(out[2],-1);
    std::cout << std::setprecision(17) << "NO_IM "<<out[0]<<" "<<out[1]<<" "<<out[2]<<"\n";
    assert(od_integrate(mz, ints, ims, 5, 100.1, 100.4, 1, 0.9, 1.3, out)==0);
    near(out[0],70); near(out[1],30*100.2+40*100.3); near(out[2],30*1.0+40*1.2);
    std::cout << "WITH_IM "<<out[0]<<" "<<out[1]<<" "<<out[2]<<"\n";
    // Both known OpenMS implementations include IM upper/lower boundaries.
    assert(od_integrate(mz, ints, ims, 5, 100.1, 100.4, 1, 1.0, 1.0, out)==0);
    near(out[0],30); near(out[1],30*100.2); near(out[2],30*1.0);

    double left=100, right=100; assert(od_adjust_window(&right,&left,20,1)==0);
    near(left,99.999); near(right,100.001);
    std::cout << "PPM "<<left<<" "<<right<<"\n";
    left=1; right=1; assert(od_adjust_window(&right,&left,10,0)==0);
    near(left,0); near(right,6);
    std::cout << "DA "<<left<<" "<<right<<"\n";
    assert(od_integrate(mz, ints, nullptr, 5, 100.1, 100.4, 1, 0, 1, out)==1);
    assert(od_integrate(mz, ints, nullptr, 5, 100.5, 100.1, 0, 0, 0, out)==1);
    assert(od_adjust_window(&right,&left,0,1)==1);
    std::cout << "native_scientific_kernel=PASS\n";
}
