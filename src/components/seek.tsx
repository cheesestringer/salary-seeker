import logo from 'data-base64:../../assets/logo.svg';
import type { PlasmoCSUIProps } from 'plasmo';
import { useEffect, useState, type FC } from 'react';
import { getRangeFormat } from '~common';
import { annualSalaryPeriod, salarySeeker, seeking } from '~constants';
import { getPrice, type SalaryRange, type SalaryResult } from '~services/salaryService';
import { SeekGraphQLError, SeekJobNotFoundError } from '~services/seekGraphql';

interface SeekProps extends PlasmoCSUIProps {
  id?: string;
}

const salaryPeriodLabels: Record<string, string> = {
  hourly: 'per hour',
  monthly: 'per month'
};

const formatSalaryRange = (range: SalaryRange) => {
  const formattedRange = getRangeFormat(range.min, range.max);
  const periodLabel = salaryPeriodLabels[range.period] ?? (range.period === annualSalaryPeriod ? '' : `(${range.period})`);
  return periodLabel ? `${formattedRange} ${periodLabel}` : formattedRange;
};

const getSalaryDisplay = (salary: SalaryResult) => {
  const { advertised, seekSearchRange } = salary;
  const overlap =
    advertised?.period === annualSalaryPeriod && seekSearchRange?.period === annualSalaryPeriod
      ? {
          min: Math.max(advertised.min, seekSearchRange.min),
          max: Math.min(advertised.max, seekSearchRange.max),
          period: annualSalaryPeriod
        }
      : undefined;
  const range: SalaryRange | undefined = overlap && overlap.min <= overlap.max ? overlap : advertised ?? seekSearchRange;
  const details = [
    advertised && `Company range: ${formatSalaryRange(advertised)}`,
    seekSearchRange && `Seek range: ${formatSalaryRange(seekSearchRange)}`,
    advertised && seekSearchRange && overlap && overlap.min > overlap.max ? 'Ranges do not overlap; showing the advertised range.' : undefined
  ]
    .filter(Boolean)
    .join('\n');

  return range ? { range, details } : undefined;
};

export const Seek: FC<SeekProps> = ({ anchor, id }) => {
  const [message, setMessage] = useState('');
  const [salary, setSalary] = useState<SalaryResult | null>(null);

  useEffect(() => {
    const controller = new AbortController();
    let observer: IntersectionObserver | undefined;

    const getJobPrice = async (href: string, title?: string, companyName?: string) => {
      try {
        if (!title) {
          throw new Error('Failed to find job title.');
        }

        const result = await getPrice(href, title, companyName, controller.signal);
        if (controller.signal.aborted) {
          return;
        }

        if (!result) {
          throw new Error('No salary information found.');
        }

        setSalary(result);
      } catch (error) {
        if (controller.signal.aborted) {
          return;
        }

        if (error instanceof SeekJobNotFoundError) {
          console.error('[Salary Seeker] Job lookup diagnostics.', error.diagnostics);
        } else {
          console.error('[Salary Seeker] Failed to get job salary.', error);
        }
        setMessage(
          error instanceof SeekJobNotFoundError
            ? 'Not available yet'
            : error instanceof SeekGraphQLError && error.status === 429
              ? 'SEEK is temporarily limiting requests. Please try again shortly.'
              : 'Failed to get price 😵'
        );
      }
    };

    const { element } = anchor;
    const exists = element.querySelector('[data-automation="advertiser-name"]');
    const article = element.closest('article');
    const titleElement = exists
      ? document.querySelector('[data-automation="job-detail-title"]')
      : article?.querySelector('[data-automation="jobTitle"]');
    const title = titleElement?.textContent?.trim();
    const companyName = exists?.textContent?.trim() || article?.querySelector('[data-automation="jobCompany"]')?.textContent?.trim();

    if (exists) {
      void getJobPrice(window.location.href, title, companyName);
    } else if (id) {
      observer = new IntersectionObserver(entries => {
        for (const entry of entries) {
          if (entry.isIntersecting) {
            observer?.disconnect();
            void getJobPrice(`${window.location.origin}/job/${id}`, title, companyName);
          }
        }
      });

      observer.observe(anchor.element);
    }

    return () => {
      controller.abort();
      observer?.disconnect();
    };
  }, [anchor, id]);

  const salaryDisplay = salary ? getSalaryDisplay(salary) : undefined;

  return (
    <div className="container">
      <img className="logo" src={logo} alt={salarySeeker} title={salarySeeker} />
      {message && <span className="message">{message}</span>}
      {!message &&
        (salaryDisplay ? (
          <span
            className="price"
            title={salaryDisplay.details}
            aria-label={`${formatSalaryRange(salaryDisplay.range)}. ${salaryDisplay.details.replace(/\n/g, '. ')}`}>
            {formatSalaryRange(salaryDisplay.range)}
          </span>
        ) : (
          <span className="price">{seeking}</span>
        ))}
    </div>
  );
};
