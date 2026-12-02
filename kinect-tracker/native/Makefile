LF2   := ../vendor/libfreenect2/install
BREW  := $(shell brew --prefix)
OUT   := build/kinect-bridge

CXXFLAGS := -O2 -std=c++17 -Wall -Wno-deprecated-declarations -I$(LF2)/include -I$(BREW)/include
LDFLAGS  := -L$(LF2)/lib -L$(BREW)/lib -lfreenect2 -lturbojpeg -Wl,-rpath,$(abspath $(LF2)/lib)

$(OUT): kinect-bridge.cpp
	@mkdir -p build
	$(CXX) $(CXXFLAGS) $< -o $@ $(LDFLAGS)

clean:
	rm -rf build

.PHONY: clean
