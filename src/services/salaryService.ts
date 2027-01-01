import { getMiddle, isDevelopment } from '~common';
import { annualSalaryPeriod, maxRequests } from '~constants';
import { createSeekJobSearchApi } from '~services/seekGraphql';
import type { SeekJobSearchApi } from '~services/seekGraphql.types';

const salaryRoundingIncrement = 1_000;
const salarySearchTolerance = salaryRoundingIncrement;
const seededSalarySearchTolerance = salaryRoundingIncrement / 2;
const salaryBoundsAreClose = (minimum: number, maximum: number) => maximum - minimum <= salarySearchTolerance;
const roundSalary = (value: number) => Math.round(value / salaryRoundingIncrement) * salaryRoundingIncrement;

interface SalarySearch {
  jobId: string;
  title: string;
  advertiserId: string | null;
  api: SeekJobSearchApi;
  signal: AbortSignal;
}

export interface SalaryRange {
  min: number;
  max: number;
  period: string;
}

export interface SalaryResult {
  advertised?: SalaryRange;
  seekSearchRange?: SalaryRange;
}

const searchJob = (search: SalarySearch, min: number, max: number) => {
  return search.api.containsJobInSalaryRange(search.jobId, search.title, search.advertiserId, min, max, search.signal);
};

const findSalaryBoundary = async (
  seed: number,
  min: number,
  max: number,
  direction: 'minimum' | 'maximum',
  searchAt: (value: number) => Promise<boolean>
): Promise<number | null> => {
  const isIncreasing = direction === 'minimum';
  let requests = 0;
  const probe = async (value: number) => {
    requests++;
    return searchAt(value);
  };

  let point = seed;
  let pointHasJob = await probe(point);
  const expandUp = pointHasJob !== isIncreasing;
  let step = salaryRoundingIncrement;
  let lower = seed;
  let upper = seed;
  let lowerHasJob = pointHasJob;
  let bracketed = false;

  while (requests < maxRequests && !bracketed) {
    const candidate = expandUp ? Math.min(max, point + step) : Math.max(min, point - step);
    if (candidate === point) {
      break;
    }

    const candidateHasJob = await probe(candidate);
    if (candidateHasJob !== pointHasJob) {
      if (candidate > point) {
        lower = point;
        lowerHasJob = pointHasJob;
        upper = candidate;
      } else {
        lower = candidate;
        lowerHasJob = candidateHasJob;
        upper = point;
      }
      bracketed = true;
    } else {
      point = candidate;
      pointHasJob = candidateHasJob;
      step *= 2;
    }
  }

  if (!bracketed) {
    const boundaryIsAtLimit = pointHasJob && ((direction === 'minimum' && point === min) || (direction === 'maximum' && point === max));
    return boundaryIsAtLimit ? roundSalary(point) : null;
  }

  while (requests < maxRequests && upper - lower > seededSalarySearchTolerance) {
    const searchValue = getMiddle(lower, upper);
    if (searchValue === lower || searchValue === upper) {
      break;
    }

    const jobFound = await probe(searchValue);
    if (jobFound === lowerHasJob) {
      lower = searchValue;
      lowerHasJob = jobFound;
    } else {
      upper = searchValue;
    }
  }

  if (upper - lower > seededSalarySearchTolerance) {
    if (isDevelopment()) {
      console.log(`Salary boundary not found within $${seededSalarySearchTolerance} after ${requests} requests.`);
    }
    return null;
  }

  if (isDevelopment()) {
    console.log(`Salary boundary found within $${seededSalarySearchTolerance} after ${requests} requests.`);
  }

  return roundSalary(getMiddle(lower, upper));
};

const getJobId = (href: string) => {
  try {
    const url = new URL(href);
    // Embedded jobs use query params while jobs opened in new tabs use rest format
    const jobId = url.searchParams.get('jobId');
    return jobId ?? url.pathname.split('/')[2];
  } catch {
    throw new Error(`Failed to find jobId for url ${href}.`);
  }
};

export const getPrice = async (href: string, title: string, companyName: string | undefined, signal: AbortSignal): Promise<SalaryResult | null> => {
  const jobId = getJobId(href);
  if (!jobId) {
    return null;
  }

  const api = createSeekJobSearchApi();
  const job = await api.findJob(jobId, title, companyName, signal);
  const salary = job.salary;
  const advertised =
    salary &&
    salary.period &&
    typeof salary.min === 'number' &&
    typeof salary.max === 'number' &&
    Number.isFinite(salary.min) &&
    Number.isFinite(salary.max) &&
    salary.min >= 0 &&
    salary.max >= salary.min
      ? { min: salary.min, max: salary.max, period: salary.period }
      : undefined;

  if (advertised && advertised.period !== annualSalaryPeriod) {
    return { advertised };
  }

  const search: SalarySearch = {
    jobId,
    title: job.title,
    advertiserId: job.advertiserId,
    api,
    signal
  };

  const minRange = 0;
  const maxRange = 1_000_000;
  let maxSalary =
    advertised && advertised.max <= maxRange
      ? await findSalaryBoundary(advertised.max, minRange, maxRange, 'maximum', value => searchJob(search, value, maxRange))
      : null;
  if (maxSalary === null) {
    maxSalary = await getMaxSalary(search, minRange, maxRange);
  }

  let minSalary =
    advertised && advertised.min > minRange && advertised.min <= maxSalary
      ? await findSalaryBoundary(advertised.min, minRange, maxSalary, 'minimum', value => searchJob(search, minRange, value))
      : null;
  if (minSalary === null) {
    minSalary = await getMinSalary(search, minRange, maxSalary);
  }

  if (minSalary >= 0 && maxSalary >= 0) {
    return {
      advertised,
      seekSearchRange: { min: minSalary, max: maxSalary, period: annualSalaryPeriod }
    };
  }

  return advertised ? { advertised } : null;
};

const getMaxSalary = async (search: SalarySearch, min: number, max: number) => {
  let minimum = min;
  let maximum = max;
  let searchValue = getMiddle(minimum, maximum);

  // Limit number of requests
  for (let i = 0; i < maxRequests; i++) {
    console.log(searchValue, minimum, maximum);
    const jobFound = await searchJob(search, searchValue, maximum);
    if (jobFound) {
      minimum = searchValue;
    } else {
      maximum = searchValue;
    }

    searchValue = getMiddle(minimum, maximum);
    if (salaryBoundsAreClose(minimum, maximum)) {
      if (isDevelopment()) {
        console.log(`Max salary found within $${salarySearchTolerance} after ${i + 1} requests.`);
      }
      return roundSalary(searchValue);
    }
  }

  if (isDevelopment()) {
    console.log(`Max salary not found after ${maxRequests} requests.`);
  }

  return roundSalary(searchValue);
};

const getMinSalary = async (search: SalarySearch, min: number, max: number) => {
  let minimum = min;
  let maximum = max;
  let searchValue = getMiddle(minimum, maximum);

  // Limit number of requests
  for (let i = 0; i < maxRequests; i++) {
    const jobFound = await searchJob(search, minimum, searchValue);
    if (jobFound) {
      maximum = searchValue;
    } else {
      minimum = searchValue;
    }

    searchValue = getMiddle(minimum, maximum);
    if (salaryBoundsAreClose(minimum, maximum)) {
      if (isDevelopment()) {
        console.log(`Min salary found within $${salarySearchTolerance} after ${i + 1} requests.`);
      }
      return roundSalary(searchValue);
    }
  }

  if (isDevelopment()) {
    console.log(`Min salary not found after ${maxRequests} requests.`);
    console.log(searchValue);
  }
  return roundSalary(searchValue);
};
