import React, { useRef, useState, useCallback } from "react";
import Webcam from "react-webcam";
import { useNavigate } from "react-router-dom";
import { createDraftJob, startJobScan } from "../api";
import { motion, AnimatePresence } from "framer-motion";

function dataURLtoFile(dataurl: string, filename: string): File {
  const arr = dataurl.split(",");
  const mime = arr[0].match(/:(.*?);/)?.[1];
  const bstr = atob(arr[1]);
  let n = bstr.length;
  const u8arr = new Uint8Array(n);
  while (n--) {
    u8arr[n] = bstr.charCodeAt(n);
  }
  return new File([u8arr], filename, { type: mime });
}

export default function Capture() {
  const webcamRef = useRef<Webcam>(null);
  const [capturedImages, setCapturedImages] = useState<string[]>([]);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const navigate = useNavigate();

  const capture = useCallback(() => {
    const imageSrc = webcamRef.current?.getScreenshot();
    if (imageSrc) {
      setCapturedImages((prev) => [...prev, imageSrc]);
    }
  }, [webcamRef]);

  const submitAll = async () => {
    if (capturedImages.length === 0) return;
    setIsSubmitting(true);
    
    try {
      // Process in chunks to avoid overwhelming the network
      const chunkSize = 5;
      for (let i = 0; i < capturedImages.length; i += chunkSize) {
        const chunk = capturedImages.slice(i, i + chunkSize);
        
        await Promise.all(chunk.map(async (dataUrl, idx) => {
          const file = dataURLtoFile(dataUrl, `capture_${i + idx}.jpg`);
          // Upload draft
          const draft = await createDraftJob([file]);
          // Dispatch background job to Inngest
          await startJobScan(draft.job_id);
        }));
      }
      
      // Clear and redirect
      setCapturedImages([]);
      navigate("/dashboard");
    } catch (err) {
      console.error("Submission failed", err);
      alert("Failed to submit images. Please try again.");
    } finally {
      setIsSubmitting(false);
    }
  };

  const removeImage = (index: number) => {
    setCapturedImages((prev) => prev.filter((_, i) => i !== index));
  };

  if (isSubmitting) {
    return (
      <div className="capture" style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', height: '100vh', textAlign: 'center', padding: '20px' }}>
        <div className="spinner" style={{ marginBottom: '20px' }}></div>
        <h2>Your Images are under process and will be verified soon</h2>
        <p className="subtle">Uploading {capturedImages.length} images...</p>
      </div>
    );
  }

  const videoConstraints = {
    width: { ideal: 1920 },
    height: { ideal: 1080 },
    facingMode: "environment" // Use back camera on mobile
  };

  return (
    <div className="capture bulk-capture-container" style={{ display: 'flex', flexDirection: 'column', height: '100vh', backgroundColor: '#000' }}>
      
      <div style={{ flex: 1, position: 'relative', overflow: 'hidden' }}>
        <Webcam
          audio={false}
          ref={webcamRef}
          screenshotFormat="image/jpeg"
          videoConstraints={videoConstraints}
          style={{ width: '100%', height: '100%', objectFit: 'cover' }}
        />
        <div style={{ position: 'absolute', bottom: '20px', left: 0, right: 0, display: 'flex', justifyContent: 'center' }}>
          <button 
            onClick={capture} 
            style={{ 
              width: '70px', height: '70px', borderRadius: '50%', 
              backgroundColor: 'white', border: '4px solid #FACE1D', 
              cursor: 'pointer', boxShadow: '0 4px 10px rgba(0,0,0,0.5)' 
            }} 
          />
        </div>
      </div>

      <div style={{ padding: '15px', backgroundColor: '#12141a', display: 'flex', flexDirection: 'column', gap: '15px' }}>
        <div style={{ display: 'flex', overflowX: 'auto', gap: '10px', paddingBottom: '10px' }}>
          <AnimatePresence>
            {capturedImages.map((src, idx) => (
              <motion.div 
                key={idx}
                initial={{ opacity: 0, scale: 0.8 }}
                animate={{ opacity: 1, scale: 1 }}
                exit={{ opacity: 0, scale: 0.8 }}
                style={{ position: 'relative', flexShrink: 0 }}
              >
                <img src={src} alt={`Captured ${idx}`} style={{ height: '80px', width: '60px', objectFit: 'cover', borderRadius: '8px', border: '2px solid #333' }} />
                <button 
                  onClick={() => removeImage(idx)}
                  style={{ position: 'absolute', top: '-5px', right: '-5px', background: 'red', color: 'white', borderRadius: '50%', width: '20px', height: '20px', display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: '12px', border: 'none', cursor: 'pointer' }}
                >
                  &times;
                </button>
              </motion.div>
            ))}
          </AnimatePresence>
          {capturedImages.length === 0 && (
            <div style={{ height: '80px', display: 'flex', alignItems: 'center', color: '#666' }}>
              No images captured yet.
            </div>
          )}
        </div>
        
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
          <span style={{ color: 'white' }}>{capturedImages.length} images captured</span>
          <button 
            onClick={submitAll} 
            disabled={capturedImages.length === 0}
            className="btn btn-primary"
            style={{ padding: '10px 20px', fontSize: '16px' }}
          >
            Submit All <i className="fa-solid fa-check" style={{ marginLeft: '8px' }} />
          </button>
        </div>
      </div>

    </div>
  );
}
