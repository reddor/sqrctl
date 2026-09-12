#pragma once
// Minimal GlobalFlag machinery, matching the sane mainconfig.h API the code
// uses (GLOBALFLAG / GLOBALFLAGREF / GlobalFlag::<name>::isSet). Self-contained:
// no json, no webinterface, no other sane deps.
#include <string>
#include <vector>

class GlobalFlagList
{
private:
	struct Flag
	{
		std::string name;
		bool *target;
	};
	std::vector<Flag> items;

public:
	void add(const std::string &name, bool *target)
	{
		items.push_back({name, target});
	}
	bool *get(const std::string &name)
	{
		for (size_t i = 0; i < items.size(); i++)
			if (items[i].name == name)
				return items[i].target;
		return nullptr;
	}
	bool set(const std::string &name, bool value)
	{
		auto v = get(name);
		if (!v)
			return false;
		*v = value;
		return true;
	}
};

extern GlobalFlagList *globalFlags;

class GlobalFlagObject
{
public:
	GlobalFlagObject(const std::string &name, bool *target)
	{
		if (globalFlags == nullptr)
			globalFlags = new GlobalFlagList();
		globalFlags->add(name, target);
	}
	~GlobalFlagObject()
	{
		if (globalFlags)
		{
			delete globalFlags;
			globalFlags = nullptr;
		}
	}
};

#define GLOBALFLAG(x, value, z, deprecated) \
	namespace GlobalFlag                     \
	{                                        \
		namespace x                          \
		{                                      \
			bool isSet = value;              \
			GlobalFlagObject t(z, &isSet);   \
		}                                      \
	}

#define GLOBALFLAGREF(x) \
	namespace GlobalFlag \
	{                    \
		namespace x      \
		{                 \
			extern bool isSet; \
		}                 \
	}
