import React, { useState, useEffect, useRef, useMemo } from 'react';
import { ChevronDown, Search, Loader2, RefreshCw, BookOpen } from 'lucide-react';

function formatBranchTagList(option) {
  if (!option) return '';
  if (option.isCommon) return 'All Branches';
  return (option.branches || []).map((b) => String(b).toUpperCase()).join(', ');
}

export default function SearchableSubjectSelect({
  id,
  year,
  value,
  options = [],
  loading = false,
  error = '',
  disabled = false,
  hasValidationError = false,
  onChange,
  onRetry,
}) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [highlightedIndex, setHighlightedIndex] = useState(0);
  const containerRef = useRef(null);
  const searchInputRef = useRef(null);

  const selectedOption = useMemo(
    () => options.find((opt) => opt.subjectId === value) || null,
    [options, value]
  );

  const filteredOptions = useMemo(() => {
    const trimmed = query.trim().toLowerCase();
    if (!trimmed) return options;
    return options.filter((opt) => {
      const nameMatch = opt.name?.toLowerCase().includes(trimmed);
      const codeMatch = opt.code?.toLowerCase().includes(trimmed);
      const branchMatch = opt.branches?.some((b) => b.toLowerCase().includes(trimmed));
      const descMatch = opt.description?.toLowerCase().includes(trimmed);
      return Boolean(nameMatch || codeMatch || branchMatch || descMatch);
    });
  }, [options, query]);

  useEffect(() => {
    if (!open) {
      setQuery('');
      return;
    }
    setHighlightedIndex(0);
    const frame = requestAnimationFrame(() => {
      searchInputRef.current?.focus();
    });
    return () => cancelAnimationFrame(frame);
  }, [open]);

  useEffect(() => {
    setOpen(false);
    setQuery('');
  }, [year]);

  useEffect(() => {
    if (!open) return undefined;
    const handleClickOutside = (e) => {
      if (containerRef.current && !containerRef.current.contains(e.target)) {
        setOpen(false);
      }
    };
    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, [open]);

  const isDisabled = disabled || !year || loading;

  const handleSelectOption = (option) => {
    onChange(option);
    setOpen(false);
    setQuery('');
  };

  const handleKeyDown = (e) => {
    if (!open) {
      if ((e.key === 'Enter' || e.key === ' ' || e.key === 'ArrowDown') && !isDisabled) {
        e.preventDefault();
        setOpen(true);
      }
      return;
    }

    if (e.key === 'Escape') {
      e.preventDefault();
      setOpen(false);
    } else if (e.key === 'ArrowDown') {
      e.preventDefault();
      setHighlightedIndex((prev) =>
        filteredOptions.length === 0 ? 0 : (prev + 1) % filteredOptions.length
      );
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setHighlightedIndex((prev) =>
        filteredOptions.length === 0 ? 0 : (prev - 1 + filteredOptions.length) % filteredOptions.length
      );
    } else if (e.key === 'Enter' && filteredOptions[highlightedIndex]) {
      e.preventDefault();
      handleSelectOption(filteredOptions[highlightedIndex]);
    }
  };

  const getTriggerLabel = () => {
    if (!year) return 'Select academic year first';
    if (loading) return `Loading Year ${year} subjects...`;
    if (error) return 'Failed to load subjects';
    if (options.length === 0) return `No subjects found for Year ${year}`;
    if (selectedOption) {
      const codeSuffix = selectedOption.code ? ` (${selectedOption.code})` : '';
      const collisionSuffix =
        !selectedOption.code && selectedOption.hasNameCollision
          ? ` — ${formatBranchTagList(selectedOption)}`
          : '';
      return `${selectedOption.name}${codeSuffix}${collisionSuffix}`;
    }
    return 'Select Subject';
  };

  return (
    <div className="searchable-subject" ref={containerRef} onKeyDown={handleKeyDown}>
      <button
        id={id}
        type="button"
        role="combobox"
        aria-expanded={open}
        aria-haspopup="listbox"
        disabled={isDisabled}
        onClick={() => {
          if (!isDisabled) setOpen((prev) => !prev);
        }}
        className={[
          'searchable-subject__trigger',
          !selectedOption && !loading && !error ? 'is-placeholder' : '',
          hasValidationError ? 'has-error' : '',
          open ? 'is-open' : '',
        ]
          .filter(Boolean)
          .join(' ')}
      >
        <span className="searchable-subject__value">{getTriggerLabel()}</span>
        <span className="searchable-subject__icon">
          {loading ? (
            <Loader2 size={15} className="upload-spin-icon" />
          ) : (
            <ChevronDown size={15} />
          )}
        </span>
      </button>

      {error && !loading && (
        <div className="searchable-subject__error-row">
          <span>{error}</span>
          {onRetry && (
            <button type="button" className="searchable-subject__retry" onClick={onRetry}>
              <RefreshCw size={12} />
              <span>Retry</span>
            </button>
          )}
        </div>
      )}

      {open && !isDisabled && !error && (
        <div className="searchable-subject__menu" role="dialog" aria-label="Searchable subjects">
          {options.length > 0 && (
            <div className="searchable-subject__search-wrap">
              <Search size={14} className="searchable-subject__search-icon" />
              <input
                ref={searchInputRef}
                type="search"
                className="searchable-subject__search"
                value={query}
                onChange={(e) => {
                  setQuery(e.target.value);
                  setHighlightedIndex(0);
                }}
                placeholder="Search subject, code, or branch..."
                aria-label="Search subjects"
              />
            </div>
          )}

          <ul className="searchable-subject__list" role="listbox">
            {filteredOptions.length === 0 ? (
              <li className="searchable-subject__empty">
                <BookOpen size={15} />
                <span>
                  {options.length === 0
                    ? `No active subjects configured for Year ${year}`
                    : `No subject matches "${query}"`}
                </span>
              </li>
            ) : (
              filteredOptions.map((opt, idx) => {
                const isSelected = opt.subjectId === value;
                const isHighlighted = idx === highlightedIndex;
                return (
                  <li key={opt.subjectId} role="option" aria-selected={isSelected}>
                    <button
                      type="button"
                      className={[
                        'searchable-subject__option',
                        isSelected ? 'is-selected' : '',
                        isHighlighted ? 'is-highlighted' : '',
                      ]
                        .filter(Boolean)
                        .join(' ')}
                      onMouseEnter={() => setHighlightedIndex(idx)}
                      onClick={() => handleSelectOption(opt)}
                    >
                      <div className="searchable-subject__opt-main">
                        <span className="searchable-subject__opt-name">{opt.name}</span>
                        {opt.code && (
                          <span className="searchable-subject__opt-code">{opt.code}</span>
                        )}
                      </div>
                      <span className="searchable-subject__opt-branches">
                        {formatBranchTagList(opt)}
                      </span>
                    </button>
                  </li>
                );
              })
            )}
          </ul>
        </div>
      )}
    </div>
  );
}
