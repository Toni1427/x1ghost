import React from 'react';
import { FileText, Download, ArrowDown, ExternalLink } from 'lucide-react';
import { FlowNode } from '../../types';

interface DocumentMessageProps {
  node: FlowNode;
  timestamp: string;
}

export const DocumentMessage: React.FC<DocumentMessageProps> = ({ node, timestamp }) => {
  const fileData = node.fileData || {
    fileName: 'documento_exclusivo.pdf',
    fileSizeFormatted: '1.8 MB',
    fileUrl: '#',
  };

  const handleOpenPdf = (e: React.MouseEvent) => {
    e.stopPropagation();
    if (fileData.fileUrl && fileData.fileUrl !== '#') {
      window.open(fileData.fileUrl, '_blank');
    }
  };

  return (
    <div className="w-full max-w-[320px] select-none">
      {/* WhatsApp Document Card */}
      <div
        onClick={handleOpenPdf}
        className="bg-[#f0f2f5] hover:bg-[#e7e9ec] transition-colors rounded-xl p-3 flex items-center justify-between gap-3 cursor-pointer border border-[#e2e5e9] group"
        title="Clique para abrir ou baixar o arquivo PDF"
      >
        <div className="flex items-center gap-3 overflow-hidden">
          {/* PDF Badge Icon */}
          <div className="w-10 h-10 rounded-lg bg-red-500/10 border border-red-500/20 flex flex-col items-center justify-center shrink-0 text-red-500 group-hover:scale-105 transition-transform">
            <FileText className="w-5 h-5 text-red-500" />
            <span className="text-[8px] font-black tracking-tighter text-red-600 leading-none mt-0.5">
              PDF
            </span>
          </div>

          {/* File Name & Details */}
          <div className="overflow-hidden text-left">
            <p className="text-xs sm:text-sm font-semibold text-[#111b21] truncate max-w-[190px]">
              {fileData.fileName || 'Arquivo.pdf'}
            </p>
            <div className="flex items-center gap-1.5 text-[11px] text-[#667781] font-medium mt-0.5">
              <span>{fileData.fileSizeFormatted || 'PDF'}</span>
              <span>•</span>
              <span className="uppercase text-[10px] text-red-500 font-bold">PDF</span>
              {fileData.pageCount && (
                <>
                  <span>•</span>
                  <span>{fileData.pageCount} pág.</span>
                </>
              )}
            </div>
          </div>
        </div>

        {/* Download Button */}
        <div className="w-8 h-8 rounded-full bg-white group-hover:bg-[#00a884] group-hover:text-white border border-[#d1d7db] flex items-center justify-center shrink-0 transition-all shadow-xs text-[#54656f]">
          <Download className="w-4 h-4" />
        </div>
      </div>
    </div>
  );
};

export default DocumentMessage;

