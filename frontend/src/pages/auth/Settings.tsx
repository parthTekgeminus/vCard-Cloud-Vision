import { useState } from "react";
import { useAuth } from "../../context/AuthContext";
import { updatePassword as apiUpdatePassword } from "../../api";
import { useNavigate } from "react-router-dom";

export function Settings() {
  const { user, deleteAccount, logout } = useAuth();
  const navigate = useNavigate();
  const [oldPassword, setOldPassword] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [msg, setMsg] = useState("");
  const [error, setError] = useState("");

  const handleUpdatePassword = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await apiUpdatePassword({ old_password: oldPassword, new_password: newPassword });
      setMsg("Password updated successfully.");
      setError("");
      setOldPassword("");
      setNewPassword("");
    } catch (err: any) {
      setError(err.message || "Failed to update password.");
      setMsg("");
    }
  };

  const handleDelete = async () => {
    if (confirm("Are you sure you want to delete your account? This action cannot be undone.")) {
      await deleteAccount();
      navigate("/login");
    }
  };

  return (
    <div className="container" style={{maxWidth: '600px', margin: '2rem auto'}}>
      <h1>Account Settings</h1>
      <p>Logged in as: {user?.email}</p>
      
      <div className="card" style={{padding: '1.5rem', margin: '2rem 0'}}>
        <h3>Update Password</h3>
        {error && <p style={{color: 'var(--danger)'}}>{error}</p>}
        {msg && <p style={{color: 'var(--success)'}}>{msg}</p>}
        <form onSubmit={handleUpdatePassword} style={{display: 'flex', flexDirection: 'column', gap: '1rem', marginTop: '1rem'}}>
          <input type="password" placeholder="Old Password" value={oldPassword} onChange={e => setOldPassword(e.target.value)} required className="form-control" />
          <input type="password" placeholder="New Password" value={newPassword} onChange={e => setNewPassword(e.target.value)} required className="form-control" />
          <button type="submit" className="btn btn-primary">Update Password</button>
        </form>
      </div>

      <div className="card" style={{padding: '1.5rem', border: '1px solid var(--danger)'}}>
        <h3 style={{color: 'var(--danger)'}}>Danger Zone</h3>
        <p>Once you delete your account, there is no going back. Please be certain.</p>
        <button onClick={handleDelete} className="btn btn-danger" style={{marginTop: '1rem'}}>Delete Account</button>
      </div>
      
      <button onClick={() => { logout(); navigate("/login"); }} className="btn btn-ghost" style={{marginTop: '2rem'}}>Log Out</button>
    </div>
  );
}
