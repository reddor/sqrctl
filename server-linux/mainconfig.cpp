// Definition of the single global flag registry. The macro only references it
// via an extern declaration; exactly one translation unit defines it.
#include "mainconfig.h"

GlobalFlagList *globalFlags = nullptr;
