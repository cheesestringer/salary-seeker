export interface SearchContext {
  country: 'AU' | 'NZ';
  locale: 'en-AU' | 'en-NZ';
  sessionId: string;
  visitorId: string;
  searchToken?: string;
}

export interface JobSearchFilters {
  title: string;
  advertiserId?: string | null;
  salaryMin?: number | null;
  salaryMax?: number | null;
}

export interface SeekJob {
  id: string;
  title: string;
  advertiser?: {
    id?: string | null;
  } | null;
  salary?: SeekJobSalary | null;
}

export interface SeekJobSalary {
  period?: string | null;
  min?: number | null;
  max?: number | null;
}

export interface SeekJobDetails {
  title: string;
  advertiserId: string | null;
  salary?: SeekJobSalary | null;
}

export interface SeekGraphQLResponse {
  data?: {
    jobSearchV7?: {
      results?: {
        jobs?: SeekJob[];
      };
      context?: {
        searchToken?: string;
      };
    };
  };
  errors?: Array<{
    message?: string;
  }>;
}

export interface SeekJobSearchApi {
  findJob(jobId: string, title: string, companyName: string | undefined, signal: AbortSignal): Promise<SeekJobDetails>;
  containsJobInSalaryRange(jobId: string, title: string, advertiserId: string | null, min: number, max: number, signal: AbortSignal): Promise<boolean>;
}
