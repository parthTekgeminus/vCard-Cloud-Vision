import { useEffect, useState } from "react";
import { motion } from "framer-motion";

export default function OpenCVScanner({ imageUrl }: { imageUrl?: string }) {
  const [progress, setProgress] = useState(0);

  useEffect(() => {
    // Fake progress bar for the uploading/scanning phase
    const interval = setInterval(() => {
      setProgress(p => {
        if (p >= 95) return p;
        return p + (Math.random() * 10 + 5);
      });
    }, 400);
    return () => clearInterval(interval);
  }, []);

  // Generate fixed positions for the pulsing dots inside the frame
  const dots = [
    { top: '25%', left: '20%' },
    { top: '15%', left: '60%' },
    { top: '55%', left: '35%' },
    { top: '40%', left: '75%' },
    { top: '75%', left: '65%' }
  ];

  return (
    <div className="fixed inset-0 z-50 bg-black flex flex-col font-sans">
      {/* Header / Close button */}
      <div className="absolute top-0 left-0 right-0 p-6 flex justify-end z-20">
         <button className="w-8 h-8 rounded-full bg-white/20 flex items-center justify-center text-white backdrop-blur-sm">
           <i className="fa-solid fa-xmark text-sm"></i>
         </button>
      </div>

      {/* Image & Scanner Overlay */}
      <div className="relative flex-1 w-full overflow-hidden flex items-center justify-center">
        {imageUrl ? (
          <img 
            src={imageUrl} 
            alt="Scanning" 
            className="absolute inset-0 w-full h-full object-contain opacity-70"
          />
        ) : (
          <div className="absolute inset-0 w-full h-full bg-gray-900" />
        )}
        
        {/* Dark overlay with clear center using box-shadow trick */}
        <div 
          className="relative w-[85%] max-w-sm aspect-[3/4] sm:aspect-[3/2] rounded-2xl z-10"
          style={{ boxShadow: '0 0 0 9999px rgba(0,0,0,0.6)' }}
        >
          {/* Glowing LMIA Indigo Border */}
          <motion.div 
            animate={{ opacity: [0.6, 1, 0.6] }}
            transition={{ repeat: Infinity, duration: 1.5, ease: "easeInOut" }}
            className="absolute inset-0 border-[3px] border-[#818CF8] rounded-2xl shadow-[0_0_20px_rgba(129,140,248,0.45),inset_0_0_20px_rgba(129,140,248,0.35)] pointer-events-none"
          />

          {/* Pulsing Dots inside the frame */}
          {dots.map((dot, i) => (
            <motion.div
              key={i}
              initial={{ scale: 0, opacity: 0 }}
              animate={{ scale: [0, 1.2, 1], opacity: [0, 1, 0] }}
              transition={{ 
                repeat: Infinity, 
                duration: 2, 
                delay: i * 0.3,
                ease: "easeInOut"
              }}
              className="absolute w-6 h-6 bg-[#818CF8] rounded-full shadow-[0_0_12px_#818CF8] border-2 border-white pointer-events-none"
              style={{ top: dot.top, left: dot.left }}
            />
          ))}
          
          {/* Scanner Line */}
          <motion.div 
             animate={{ top: ['0%', '100%', '0%'] }}
             transition={{ repeat: Infinity, duration: 3, ease: "linear" }}
             className="absolute left-0 right-0 h-0.5 bg-[#818CF8] shadow-[0_0_8px_#818CF8] pointer-events-none"
          />
        </div>
      </div>

      {/* Bottom Sheet */}
      <div className="bg-white rounded-t-3xl p-8 pb-12 z-20 flex flex-col items-center shadow-[0_-10px_40px_rgba(0,0,0,0.25)] relative">
        <h3 className="text-gray-800 font-bold text-lg mb-6 tracking-wide">Processing...</h3>
        
        {/* Progress bar */}
        <div className="w-full max-w-xs h-1.5 bg-gray-200 rounded-full overflow-hidden">
          <motion.div 
            className="h-full bg-[#4F4BC4] rounded-full"
            initial={{ width: 0 }}
            animate={{ width: `${progress}%` }}
            transition={{ ease: "easeOut", duration: 0.5 }}
          />
        </div>
        
        <button className="mt-8 text-sm font-semibold text-gray-400 hover:text-gray-600 transition-colors">
          Need help?
        </button>
      </div>
    </div>
  );
}
