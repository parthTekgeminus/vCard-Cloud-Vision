import { useEffect, useState } from "react";
import { useSearchParams, useNavigate } from "react-router-dom";

export function VerifyEmail() {
  const [searchParams] = useSearchParams();
  const token = searchParams.get("token");
  const navigate = useNavigate();
  
  const [status, setStatus] = useState<"loading" | "success" | "error">("loading");
  const [message, setMessage] = useState("Verifying your email address...");

  useEffect(() => {
    if (!token) {
      setStatus("error");
      setMessage("No verification token provided in the URL.");
      return;
    }

    const verifyToken = async () => {
      try {
        const response = await fetch(`${import.meta.env.VITE_API_URL || "http://localhost:8000"}/auth/verify`, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
          },
          body: JSON.stringify({ token }),
        });

        if (response.ok) {
          setStatus("success");
          setMessage("Your email has been successfully verified!");
        } else {
          const data = await response.json();
          setStatus("error");
          setMessage(data.detail || "Verification failed. The token may be expired or invalid.");
        }
      } catch (error) {
        setStatus("error");
        setMessage("An error occurred while verifying your email.");
      }
    };

    verifyToken();
  }, [token]);

  return (
    <div className="min-h-screen bg-white font-sans text-gray-900 flex flex-col items-center justify-center py-10 px-6">
      {/* Logos */}
      <div className="w-full max-w-sm flex items-center justify-center gap-4 mb-10 pt-4">
        <div className="flex items-center gap-2 font-bold text-xl text-gray-800">
          <i className="fa-solid fa-bolt text-[#00c875]"></i>
          vCard
        </div>
        <div className="w-px h-8 bg-gray-300"></div>
        <img src={`${import.meta.env.BASE_URL}tekgeminus-logo.svg`} alt="Tekgeminus" className="h-8 object-contain" />
        <div className="w-px h-8 bg-gray-300"></div>
        <img src={`${import.meta.env.BASE_URL}lmia-logo.png`} alt="LMIA" className="h-8 object-contain" />
      </div>

      <div className="w-full max-w-sm flex flex-col items-center text-center">
        {status === "loading" ? (
          <div className="flex flex-col items-center">
            <div className="spinner mb-6" style={{ width: '40px', height: '40px', borderTopColor: '#00c875' }}></div>
            <h1 className="text-2xl font-bold mb-2">Email Verification</h1>
            <p className="text-sm text-gray-500 mb-8">{message}</p>
          </div>
        ) : status === "success" ? (
          <div className="flex flex-col items-center">
            <i className="fa-solid fa-circle-check text-[#00c875] text-5xl mb-4"></i>
            <h1 className="text-2xl font-bold mb-2">Verified Successfully</h1>
            <p className="text-sm text-gray-500 mb-8">{message}</p>
          </div>
        ) : (
          <div className="flex flex-col items-center">
            <i className="fa-solid fa-circle-exclamation text-red-500 text-5xl mb-4"></i>
            <h1 className="text-2xl font-bold mb-2">Verification Failed</h1>
            <p className="text-sm text-gray-500 mb-8">{message}</p>
          </div>
        )}

        {status !== "loading" && (
          <button 
            onClick={() => navigate("/login")}
            className="w-full bg-[#00c875] hover:bg-[#00b067] text-white font-bold py-3.5 rounded-xl transition-all active:scale-[0.98]"
          >
            Go to Login
          </button>
        )}
      </div>
    </div>
  );
}
