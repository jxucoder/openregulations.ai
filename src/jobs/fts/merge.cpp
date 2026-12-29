// Merge a single dictionary partition. Preserve separate postings for words
// in the comment record (including title) and words in extracted attachments.
#include <algorithm>
#include <cstdint>
#include <cstdio>
#include <fstream>
#include <iostream>
#include <string>
#include <map>
#include <vector>
#include <stdexcept>
using namespace std;
using IDs=vector<uint32_t>;

static uint32_t varint(istream &in) {
    uint32_t value=0;
    for (int i=0; i<=28; i+=7) {
        int c=in.get();
        if (c==EOF) throw runtime_error("Incomplete postings");
        value |= uint32_t(c&127)<<i;
        if (c<128) return value;
    }
    throw runtime_error("Invalid postings");
}

static void emit(const IDs &ids, size_t total) {
    if (ids.size()*32>total) {
        vector<unsigned char> bits((total+7)/8);
        for (auto n:ids) bits[n/8] |= 1u<<(n%8);
        cout.write(reinterpret_cast<const char*>(bits.data()),bits.size());
    } else if (!ids.empty()) {
        cout.write(reinterpret_cast<const char*>(ids.data()),ids.size()*4);
    }
}

int main(int argc,char **argv) {
    if(argc!=4) return 1;
    ios::sync_with_stdio(false);
    cout.exceptions(ios::badbit|ios::failbit);
    size_t total=stoul(argv[1]);
    map<string,IDs> terms;
    for(int source=0;source<2;++source) {
        ifstream input(argv[source+2],ios::binary);
        if(!input) return 2;
        while(input.peek()!=EOF) {
            auto len=varint(input);
            if (!len || len>800) return 3;
            string word(len,'\0');
            input.read(word.data(),len);
            IDs &values=terms[word];
            auto count=varint(input);
            uint32_t n=0;
            for(uint32_t i=0;i<count;++i) {
                n+=varint(input);
                if(n>=total) throw runtime_error("Posting outside collection");
                values.push_back(n*2+source);
            }
        }
        if(input.bad()) return 4;
    }
    IDs groups[2];
    for(auto &[word,values]:terms) {
        sort(values.begin(),values.end());
        groups[0].clear(); groups[1].clear();
        for(auto value: values) {
            auto &g=groups[value%2];
            if(g.empty() || g.back()!=value/2) g.push_back(value/2);
        }
        uint32_t header[]={uint32_t(word.size()),uint32_t(groups[0].size()),uint32_t(groups[1].size())};
        cout.write(reinterpret_cast<const char*>(header),sizeof(header));
        cout<<word;
        emit(groups[0], total);
        emit(groups[1], total);
    }
}
