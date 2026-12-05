"""BM25 keyword retrieval.

Okapi BM25 with Lucene's IDF, log(1 + (N - df + 0.5) / (df + 0.5)), which is always positive. The classic
Okapi IDF (as in rank_bm25) goes negative for terms in more than half the documents, which wipes out results
on the tiny corpora we index (a profile with a few chunks, a handful of job postings).

The tokenizer keeps tech terms intact (c++, c#, .net, node.js, scikit-learn) and also indexes their parts,
so "node.js" matches both "node.js" and "node".
"""

import math
import re
from collections import Counter
from collections.abc import Sequence
from typing import Generic, TypeVar

TOKEN_RE = re.compile(r"\.?[a-z0-9][a-z0-9+#._-]*")
_STOPWORD_TEXT = """
a an and are as at be by for from has have in is it its of on or that the this to was were will with
you your we our they their i me my not no but if then than so such can
"""
STOPWORDS = frozenset(_STOPWORD_TEXT.split())

T = TypeVar("T")


def tokenize(text: str) -> list[str]:
    tokens: list[str] = []
    for raw in TOKEN_RE.findall(text.lower()):
        token = raw.rstrip("._-")
        if not token or token in STOPWORDS:
            continue
        tokens.append(token)
        if re.search(r"[._-]", token.strip(".")):
            tokens.extend(part for part in re.split(r"[._-]+", token) if part and part not in STOPWORDS)
    return tokens


class BM25Index(Generic[T]):
    def __init__(self, items: Sequence[T], texts: Sequence[str], k1: float = 1.5, b: float = 0.75):
        self.items = list(items)
        self.k1, self.b = k1, b
        self._tfs = [Counter(tokenize(text)) for text in texts]
        self._lengths = [sum(tf.values()) for tf in self._tfs]
        self._avg_len = (sum(self._lengths) / len(self._lengths)) if self._lengths else 0.0
        df: Counter[str] = Counter()
        for tf in self._tfs:
            df.update(tf.keys())
        n = len(self._tfs)
        self._idf = {term: math.log(1 + (n - count + 0.5) / (count + 0.5)) for term, count in df.items()}

    def score(self, query_tokens: Sequence[str], index: int) -> float:
        tf, length = self._tfs[index], self._lengths[index]
        norm = self.k1 * (1 - self.b + self.b * length / self._avg_len) if self._avg_len else self.k1
        total = 0.0
        for term in set(query_tokens):
            freq = tf.get(term, 0)
            if freq:
                total += self._idf[term] * freq * (self.k1 + 1) / (freq + norm)
        return total

    def search(self, query: str | Sequence[str], k: int = 5) -> list[tuple[T, float]]:
        query_tokens = tokenize(query if isinstance(query, str) else " ".join(query))
        if not query_tokens or not self.items:
            return []
        scored = [(i, self.score(query_tokens, i)) for i in range(len(self.items))]
        scored.sort(key=lambda pair: pair[1], reverse=True)
        return [(self.items[i], s) for i, s in scored[:k] if s > 0]
