import React from 'react';
import { ChoiceOption, SupportedLanguage } from '../../types';

interface ChoiceButtonsProps {
  options: ChoiceOption[];
  language: SupportedLanguage;
  onSelect: (option: ChoiceOption) => void;
  disabled?: boolean;
}

export const ChoiceButtons: React.FC<ChoiceButtonsProps> = ({
  options,
  language,
  onSelect,
  disabled = false,
}) => {
  if (!options || options.length === 0) return null;

  return (
    <div className="flex flex-col gap-2 my-3 px-1 animate-bubble select-none">
      {options.map((option) => {
        const label = option.label[language] || option.label.pt;
        return (
          <button
            key={option.id}
            onClick={() => onSelect(option)}
            disabled={disabled}
            className="w-full bg-[#ffffff] hover:bg-[#f0f2f5] active:bg-[#e9edef] text-[#00a884] font-semibold py-3 px-4 rounded-xl shadow-sm border border-[#e2e8f0] transition-all duration-150 text-left text-sm flex items-center justify-between group disabled:opacity-50 disabled:pointer-events-none"
          >
            <span className="text-[#111b21] group-hover:text-[#00a884] transition-colors">
              {label}
            </span>
            <span className="text-gray-400 group-hover:text-[#00a884] group-hover:translate-x-1 transition-all text-base">
              →
            </span>
          </button>
        );
      })}
    </div>
  );
};

