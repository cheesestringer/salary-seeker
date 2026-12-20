import logo from 'data-base64:../../assets/logo.svg';
import type { PlasmoCSUIProps } from 'plasmo';
import { useEffect, useState, type FC } from 'react';
import { getRangeFormat } from '~common';
import { salarySeeker, seeking } from '~constants';
import { getPrice, type SalaryRange, type SalaryResult } from '~services/salaryService';

interface SeekProps extends PlasmoCSUIProps {
  id?: string;
}

const getSalaryDisplay = (salary: SalaryResult) => {
  const { advertised, seekSearchRange } = salary;
  const overlap =
    advertised && seekSearchRange
      ? {
          min: Math.max(advertised.min, seekSearchRange.min),
          max: Math.min(advertised.max, seekSearchRange.max)
        }
      : undefined;
  const range: SalaryRange | undefined = overlap && overlap.min <= overlap.max ? overlap : advertised ?? seekSearchRange;
  const details = [
    advertised && `Advertised: ${getRangeFormat(advertised.min, advertised.max)}`,
    seekSearchRange && `SEEK search range: ${getRangeFormat(seekSearchRange.min, seekSearchRange.max)}`,
    advertised && seekSearchRange && overlap && overlap.min > overlap.max ? 'Ranges do not overlap; showing the advertised range.' : undefined
  ]
    .filter(Boolean)
    .join('\n');

  return range ? { range, details } : undefined;
};

export const Seek: FC<SeekProps> = ({ anchor, id }) => {
  const [message, setMessage] = useState('');
  const [salary, setSalary] = useState<SalaryResult | null>(null);
  const controller = new AbortController();

  useEffect(() => {
    handleJob();
  }, []);

  const handleJob = async () => {
    const { element } = anchor;
    const exists = element.querySelector('[data-automation="advertiser-name"]');
    const titleElement = exists ? document.querySelector('h1') : element.closest('article')?.querySelector('[data-automation="jobTitle"]');
    const title = titleElement?.textContent?.trim();

    // Handle job
    if (exists) {
      getJobPrice(window.location.href, title);
      return;
    }

    // Handle list job
    if (id) {
      const observer = new IntersectionObserver(async entries => {
        for (const entry of entries) {
          if (entry.isIntersecting) {
            observer.disconnect();
            getJobPrice(`${window.location.origin}/job/${id}`, title);
          }
        }
      });

      observer.observe(anchor.element);
    }
  };

  const getJobPrice = async (href: string, title?: string) => {
    try {
      if (!title) {
        throw new Error('Failed to find job title.');
      }

      const result = await getPrice(href, title, controller.signal);
      if (!result) {
        throw new Error('No salary information found.');
      }

      setSalary(result);
    } catch (error) {
      console.log(error);
      setMessage('Failed to get price 😵');
    }
  };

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
            aria-label={`${getRangeFormat(salaryDisplay.range.min, salaryDisplay.range.max)}. ${salaryDisplay.details.replace(/\n/g, '. ')}`}>
            {getRangeFormat(salaryDisplay.range.min, salaryDisplay.range.max)}
          </span>
        ) : (
          <span className="price">{seeking}</span>
        ))}
    </div>
  );
};
