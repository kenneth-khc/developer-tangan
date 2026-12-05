"""search_jobs: the SerpAPI timeout and how long answers are cached."""

import httpx

from app.jobs.serpapi import EMPTY_CACHE_SECONDS, SEARCH_TIMEOUT, search_jobs

URL = "https://serpapi.com/search.json"
POSTING = {
    "title": "Backend Developer",
    "company_name": "Acme",
    "location": "Petaling Jaya, Selangor, Malaysia",
    "description": "Build APIs with Python.",
}


def age_cache(db, seconds: float) -> None:
    db.execute("UPDATE job_cache SET fetched_at = fetched_at - ?", (seconds,))


async def search(db, settings):
    async with httpx.AsyncClient(timeout=20) as client:  # the shared client's default timeout
        return await search_jobs("Backend Developer Selangor", client, db, settings)


async def test_search_gets_a_longer_timeout_than_the_shared_client(respx_mock, db, settings):
    settings.serpapi_key = "k"
    route = respx_mock.get(URL).respond(json={"jobs_results": [POSTING]})
    postings, warning = await search(db, settings)
    assert len(postings) == 1 and warning is None
    assert route.calls.last.request.extensions["timeout"]["read"] == SEARCH_TIMEOUT


async def test_a_timeout_is_a_warning_and_is_not_cached(respx_mock, db, settings):
    settings.serpapi_key = "k"
    route = respx_mock.get(URL).mock(side_effect=httpx.ReadTimeout("slow"))
    postings, warning = await search(db, settings)
    assert postings == [] and "Could not reach SerpAPI" in warning
    route.mock(return_value=httpx.Response(200, json={"jobs_results": [POSTING]}))
    postings, warning = await search(db, settings)
    assert len(postings) == 1 and route.call_count == 2


async def test_an_empty_answer_is_cached_only_briefly(respx_mock, db, settings):
    settings.serpapi_key = "k"
    route = respx_mock.get(URL).respond(json={"jobs_results": []})
    for _ in range(2):  # the second analysis reuses the empty answer, and still says why there are no jobs
        postings, warning = await search(db, settings)
        assert postings == [] and "No live job postings found" in warning
    assert route.call_count == 1

    age_cache(db, EMPTY_CACHE_SECONDS + 1)
    route.respond(json={"jobs_results": [POSTING]})
    postings, warning = await search(db, settings)
    assert len(postings) == 1 and warning is None and route.call_count == 2


async def test_postings_stay_cached_for_job_cache_hours(respx_mock, db, settings):
    settings.serpapi_key = "k"
    route = respx_mock.get(URL).respond(json={"jobs_results": [POSTING]})
    await search(db, settings)
    age_cache(db, EMPTY_CACHE_SECONDS + 1)  # older than the empty-answer limit, well within JOB_CACHE_HOURS
    postings, warning = await search(db, settings)
    assert len(postings) == 1 and warning is None and route.call_count == 1
