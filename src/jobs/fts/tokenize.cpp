// Map UTF-8 records to hash partitions. Keep complete words to avoid collisions.
// Input: repeated little-endian uint32 row ID, length, and UTF-8 payload.
#include <algorithm>
#include <clocale>
#include <cstdint>
#include <cstdio>
#include <cstdlib>
#include <cwctype>
#include <cwchar>
#include <fstream>
#include <stdexcept>
#include <string>
#include <unordered_map>
#include <vector>
#include <zstd.h>

using namespace std;
using IDs = vector<uint32_t>;
static constexpr int partitions = 32;
static unordered_map<string, IDs> terms;
static size_t hits = 0;
static ofstream files[partitions];

static uint32_t partition(const string &word) {
    uint32_t hash = 2166136261u;
    for (unsigned char c : word) hash = (hash ^ c) * 16777619u;
    return hash % partitions;
}

static void varint(string &buf, uint32_t value) {
    while (value >= 128) {
        buf += char((value & 127) | 128);
        value >>= 7;
    }
    buf += char(value);
}

static void flush() {
    vector<string> chunks(partitions);
    for (auto &[word, ids] : terms) {
        auto &buf = chunks[partition(word)];
        varint(buf, word.size());
        buf += word;
        sort(ids.begin(), ids.end());
        ids.erase(unique(ids.begin(), ids.end()), ids.end());
        varint(buf, ids.size());
        uint32_t prev = 0;
        for (auto n : ids) {
            varint(buf, n-prev);
            prev = n;
        }
    }
    terms.clear();
    hits = 0;
    for (int i = 0; i < partitions; ++i) {
        auto &buf = chunks[i];
        if (buf.empty()) continue;
        string data(ZSTD_compressBound(buf.size()), '\0');
        size_t n = ZSTD_compress(data.data(),data.size(),buf.data(),buf.size(),2);
        if (ZSTD_isError(n)) throw runtime_error("Compression failed");
        files[i].write(data.data(), n);
    }
}

static void tokenize(uint32_t id, const string &s) {
    string word;
    auto emit = [&]() {
        // Ignore giant unbroken binary/OCR strings. Queries are capped at 200 characters.
        if (!word.empty() && word.size() <= 800) {
            auto &v = terms[word];
            if (v.empty() || v.back()!=id) {
                v.push_back(id);
                ++hits;
            }
        }
        word.clear();
    };
    mbstate_t state{};
    for (size_t i=0; i<s.size();) {
        unsigned char c=s[i];
        if (c < 128) {
            ++i;
            if (c >= 'A' && c <= 'Z') c += 32;
            if ((c>='a' && c<='z') || (c>='0' && c<='9')) {
                if (word.size()<=800) word += char(c);
            } else emit();
        } else {
            wchar_t w;
            auto n=mbrtowc(&w,s.data()+i,s.size()-i,&state);
            if (n==size_t(-1) || n==size_t(-2)) {
                state={}; ++i; emit(); continue;
            }
            i+=n;
            if (iswalnum(w)) {
                char bytes[16];
                mbstate_t output{};
                auto length=wcrtomb(bytes,towlower(w),&output);
                if(length!=size_t(-1) && word.size()<=800) word.append(bytes,length);
            } else emit();
        }
    }
    emit();
}

int main(int argc, char **argv) {
    if (argc!=2 || !setlocale(LC_CTYPE, "")) return 2;
    for(int i=0;i<partitions;++i) {
        files[i].exceptions(ios::failbit|ios::badbit);
        files[i].open(string(argv[1])+"/"+to_string(i),ios::binary);
    }
    uint32_t row[2];
    string text;
    size_t count=0;
    while(auto bytes=fread(row,1,sizeof(row),stdin)) {
        if (bytes!=sizeof(row)) return 3;
        text.resize(row[1]);
        if(fread(text.data(),1,row[1],stdin)!=row[1]) return 4;
        tokenize(row[0],text);
        if (hits>65000000 || terms.size()>2200000) flush();
        if(++count%1000000==0) fprintf(stderr,"Processed %zu records\n",count);
    }
    if(ferror(stdin)) return 5;
    flush();
    for(auto &file:files) file.close();
}
