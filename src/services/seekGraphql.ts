import { isNewZealand } from '~common';
import { newZealandQueryWhere } from '~constants';
import type { JobSearchFilters, SearchContext, SeekGraphQLResponse, SeekJob, SeekJobDetails, SeekJobSearchApi } from '~services/seekGraphql.types';

const graphqlUrl = `${window.location.origin}/graphql`;
const toSeekAnnualSalary = (salary: number | null) => (salary === null ? null : `${salary}y`);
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
`;

const isRecord = (value: unknown): value is Record<string, unknown> => {
  return typeof value === 'object' && value !== null;
};

const createSearchContext = (): SearchContext => {
  const isNZ = isNewZealand(window.location.hostname);
  return {
    country: isNZ ? 'NZ' : 'AU',
    locale: isNZ ? 'en-NZ' : 'en-AU',
    sessionId: crypto.randomUUID(),
    visitorId: crypto.randomUUID()
  };
};

const searchJobs = async (filters: JobSearchFilters, context: SearchContext, signal: AbortSignal): Promise<SeekJob[]> => {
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
          page: 1,
          pageSize: 32,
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
      'x-seek-ec-visitorid': context.sessionId,
      'x-seek-site': 'chalice'
    },
    body: JSON.stringify(requestBody)
  });

  if (!response.ok) {
    throw new Error(`Unsuccessful SEEK GraphQL response: ${response.status}`);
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
  if (searchToken) {
    context.searchToken = searchToken;
  } else if (!context.searchToken) {
    throw new Error('SEEK GraphQL response is missing the search token.');
  }

  return jobs;
};

export const createSeekJobSearchApi = (): SeekJobSearchApi => {
  const context = createSearchContext();

  return {
    async findJob(jobId, title, signal) {
      const jobs = await searchJobs({ title }, context, signal);
      const job = jobs.find(result => result.id === jobId);

      if (!job) {
        throw new Error(`Failed to find job ${jobId} in SEEK search results.`);
      }

      return {
        title: job.title,
        advertiserId: job.advertiser?.id ?? null,
        salary: job.salary
      };
    },

    async containsJobInSalaryRange(jobId, title, advertiserId, min, max, signal) {
      const jobs = await searchJobs({ title, advertiserId, salaryMin: min, salaryMax: max }, context, signal);
      return jobs.some(job => job.id === jobId);
    }
  };
};
