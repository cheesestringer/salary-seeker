import { isNewZealand } from '~common';
import { newZealandQueryWhere } from '~constants';
import type { JobSearchFilters, SearchContext, SeekGraphQLResponse, SeekJob, SeekJobDetails, SeekJobSearchApi } from '~services/seekGraphql.types';

const graphqlUrl = `${window.location.origin}/graphql`;
const toSeekAnnualSalary = (salary: number | null) => (salary === null ? null : `${salary}y`);
const searchPageSize = 256;
const maxSearchPages = 100;

export class SeekGraphQLError extends Error {
  constructor(readonly status: number) {
    super(`Unsuccessful SEEK GraphQL response: ${status}`);
    this.name = 'SeekGraphQLError';
  }
}

const jobSearchQuery = `
  query JobSearchV7Shadow($params: JobSearchV7QueryInput!) {
    jobSearchV7(params: $params) {
      results {
        jobs {
          id
          title
          advertiser {
            id
          }
          salary {
            period
            min
            max
          }
        }
      }
      context {
        searchToken
      }
    }
  }
`.trim();

export interface SeekSearchPageResult {
  page: number;
  resultCount: number;
  jobs: Array<Pick<SeekJob, 'id' | 'title'>>;
}

export interface SeekSearchFilterSummary {
  text: string;
  where: string | null;
  advertiserId: string | null;
  organisationId: string | null;
  organisationName: string | null;
  salaryMin: string | null;
  salaryMax: string | null;
}

export interface SeekSearchAttemptSummary {
  filters: SeekSearchFilterSummary;
  pagesSearched: number;
  pageResults: SeekSearchPageResult[];
}

export interface SeekJobNotFoundDiagnostics {
  jobId: string;
  title: string;
  attempts: SeekSearchAttemptSummary[];
}

export class SeekJobNotFoundError extends Error {
  constructor(readonly diagnostics: SeekJobNotFoundDiagnostics) {
    super(`Failed to find job ${diagnostics.jobId} in SEEK search results.`);
    this.name = 'SeekJobNotFoundError';
  }
}

interface SearchAttempt {
  filters: JobSearchFilters;
  pagesSearched: number;
  pageResults: SeekSearchPageResult[];
  job?: SeekJob;
}

const describeFilters = (filters: JobSearchFilters, context: SearchContext): SeekSearchFilterSummary => ({
  text: filters.title,
  where: context.country === 'NZ' ? newZealandQueryWhere : null,
  advertiserId: filters.advertiserId ?? null,
  organisationId: null,
  organisationName: null,
  salaryMin: toSeekAnnualSalary(filters.salaryMin ?? null),
  salaryMax: toSeekAnnualSalary(filters.salaryMax ?? null)
});

const describeAttempt = (attempt: SearchAttempt, context: SearchContext): SeekSearchAttemptSummary => ({
  filters: describeFilters(attempt.filters, context),
  pagesSearched: attempt.pagesSearched,
  pageResults: attempt.pageResults
});

const createSearchContext = (): SearchContext => {
  const isNZ = isNewZealand(window.location.hostname);
  return {
    country: isNZ ? 'NZ' : 'AU',
    locale: isNZ ? 'en-NZ' : 'en-AU',
    sessionId: crypto.randomUUID(),
    visitorId: crypto.randomUUID()
  };
};

const searchJobs = async (filters: JobSearchFilters, context: SearchContext, page: number, signal: AbortSignal): Promise<SeekJob[]> => {
  const { title, advertiserId = null, salaryMin = null, salaryMax = null } = filters;
  const requestId = crypto.randomUUID();
  const requestBody = {
    operationName: 'JobSearchV7Shadow',
    variables: {
      params: {
        searchIntent: {
          country: context.country,
          locale: context.locale,
          text: title,
          where: context.country === 'NZ' ? newZealandQueryWhere : null,
          whereId: null,
          distanceKms: null,
          filter: {
            advertiserId,
            categoryId: null,
            categoryName: null,
            listedAt: null,
            newSince: null,
            organisationId: null,
            organisationName: null,
            role: null,
            salaryMin: toSeekAnnualSalary(salaryMin),
            salaryMax: toSeekAnnualSalary(salaryMax),
            tags: null,
            workTypeId: null,
            workArrangementId: null,
            indigenousRoleType: null
          },
          sort: null
        },
        searchContext: {
          brand: 'seek',
          channel: 'web',
          solVisitorId: context.visitorId,
          intent: 'SEARCH',
          source: 'FE_SERP'
        },
        responseConfig: {
          results: ['jobs'],
          representations: ['uiV1'],
          page,
          pageSize: searchPageSize,
          enrichment: {
            facets: null,
            suggestions: ['locationV1', 'queryParamLabelsV1', 'sabFilterV1', 'indigenousFilterV1', 'organisationV1', 'relatedSearchesV1'],
            relatedSearchesCount: 12
          }
        },
        sessionId: context.sessionId,
        searchToken: context.searchToken
      }
    },
    query: jobSearchQuery
  };

  const response = await fetch(graphqlUrl, {
    method: 'POST',
    credentials: 'omit',
    signal,
    headers: {
      accept: 'application/graphql-response+json,application/json;q=0.9',
      'content-type': 'application/json',
      'seek-request-brand': 'seek',
      'seek-request-country': context.country,
      'x-request-id': requestId,
      'x-seek-ec-sessionid': context.sessionId,
      'x-seek-ec-visitorid': context.visitorId,
      'x-seek-site': 'chalice'
    },
    body: JSON.stringify(requestBody)
  });

  if (!response.ok) {
    throw new SeekGraphQLError(response.status);
  }

  const result: SeekGraphQLResponse = await response.json();
  if (result.errors?.length) {
    throw new Error(`SEEK GraphQL error: ${result.errors[0].message ?? 'Unknown error'}`);
  }

  const jobs = result.data?.jobSearchV7?.results?.jobs;
  if (!jobs) {
    throw new Error('Unexpected SEEK GraphQL search response.');
  }

  const searchToken = result.data?.jobSearchV7?.context?.searchToken;
  context.searchToken = searchToken;

  return jobs;
};

const findJobInSearchResults = async (filters: JobSearchFilters, jobId: string, context: SearchContext, signal: AbortSignal): Promise<SearchAttempt> => {
  const seenPages = new Set<string>();
  const pageResults: SeekSearchPageResult[] = [];
  context.searchToken = undefined;

  for (let page = 1; page <= maxSearchPages; page++) {
    const jobs = await searchJobs(filters, context, page, signal);
    pageResults.push({
      page,
      resultCount: jobs.length,
      jobs: jobs.slice(0, 5).map(({ id, title }) => ({ id, title }))
    });

    const job = jobs.find(result => result.id === jobId);
    if (job) {
      return { filters, pagesSearched: page, pageResults, job };
    }

    if (jobs.length < searchPageSize) {
      return { filters, pagesSearched: page, pageResults };
    }

    if (!context.searchToken) {
      const attempt = { filters, pagesSearched: page, pageResults };
      throw new Error(`SEEK search response omitted the pagination token for job ${jobId}; ${JSON.stringify(describeAttempt(attempt, context))}`);
    }

    const pageIds = jobs.map(result => result.id).join(',');
    if (seenPages.has(pageIds)) {
      const attempt = { filters, pagesSearched: page, pageResults };
      throw new Error(`SEEK search pagination returned duplicate pages for job ${jobId}; ${JSON.stringify(describeAttempt(attempt, context))}`);
    }
    seenPages.add(pageIds);
  }

  const attempt = { filters, pagesSearched: maxSearchPages, pageResults };
  throw new Error(`SEEK search results exceeded ${maxSearchPages} pages for job ${jobId}; ${JSON.stringify(describeAttempt(attempt, context))}`);
};

export const createSeekJobSearchApi = (): SeekJobSearchApi => {
  const context = createSearchContext();

  return {
    async findJob(jobId, title, companyName, signal) {
      const trimmedCompanyName = companyName?.trim();
      const searchTexts = Array.from(new Set([trimmedCompanyName ? `${title} ${trimmedCompanyName}` : title, title]));
      const attempts: SearchAttempt[] = [];

      for (const searchText of searchTexts) {
        const attempt = await findJobInSearchResults({ title: searchText }, jobId, context, signal);
        attempts.push(attempt);

        if (attempt.job) {
          return {
            title: attempt.job.title,
            advertiserId: attempt.job.advertiser?.id ?? null,
            salary: attempt.job.salary
          };
        }
      }

      throw new SeekJobNotFoundError({
        jobId,
        title,
        attempts: attempts.map(attempt => describeAttempt(attempt, context))
      });
    },

    async containsJobInSalaryRange(jobId, title, advertiserId, min, max, signal) {
      const attempt = await findJobInSearchResults({ title, advertiserId, salaryMin: min, salaryMax: max }, jobId, context, signal);
      return Boolean(attempt.job);
    }
  };
};
