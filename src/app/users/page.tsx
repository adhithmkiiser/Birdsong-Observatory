'use client';

import React, { useState, useEffect, useMemo } from 'react';
import { 
  Users, 
  UserPlus, 
  ShieldCheck, 
  CheckCircle2, 
  Search, 
  Edit2, 
  Trash2, 
  Building,
  Key,
  Database,
  Radio,
  Layers,
  Sparkles
} from 'lucide-react';
import { useRole } from '@/components/layout/RoleContext';
import { User, UserRole } from '@/types/database';
import { supabase } from '@/lib/supabase';
import { sendOneTimePasswordEmail } from '@/lib/emailService';
import { AdminNavTabs } from '@/components/admin/AdminNavTabs';

export default function UserManagementPage() {
  const { usersList, currentUser, currentRole, deleteUser, updateUserCredentials, addUser } = useRole();

  const [searchQuery, setSearchQuery] = useState('');
  const [successMsg, setSuccessMsg] = useState('');

  // Modal States
  const [isCreateOpen, setIsCreateOpen] = useState(false);
  const [editingUser, setEditingUser] = useState<User | null>(null);
  const [deleteConfirmId, setDeleteConfirmId] = useState<string | null>(null);

  // Form States
  const [formName, setFormName] = useState('');
  const [formEmail, setFormEmail] = useState('');
  const [formRole, setFormRole] = useState<UserRole>('Project Manager');
  const [formOrg, setFormOrg] = useState('IISER Tirupati Bird Lab');
  const [formProjectType, setFormProjectType] = useState<'PAM' | 'Live' | 'Both'>('Both');
  const [formAssignedProjects, setFormAssignedProjects] = useState<string[]>([]);
  const [formAssignedSites, setFormAssignedSites] = useState<string[]>([]);

  const [projects, setProjects] = useState<any[]>([]);
  const [sites, setSites] = useState<any[]>([]);

  useEffect(() => {
    async function loadOptions() {
      try {
        const [projRes, sitesRes, liveSitesRes, lantanaSitesRes] = await Promise.all([
          supabase.from('projects').select('id, name, project_type').order('created_at', { ascending: false }),
          supabase.from('sites').select('id, name, project_id, unique_site_id'),
          supabase.from('live_sites').select('id, name, project_id'),
          supabase.from('lantana_sites').select('id, site_name, project_id')
        ]);

        const p = projRes.data || [];
        const projectMap = new Map<string, any>(p.map((proj: any) => [proj.id, proj]));

        type GroupedSiteOption = {
          id: string;
          name: string;
          project_id: string;
          project_name: string;
          source: 'PAM' | 'Lantana' | 'Live';
          stationCount: number;
          rowIds: string[];
        };

        const addGroupedSite = (
          map: Map<string, GroupedSiteOption>,
          projId: string,
          siteName: string,
          source: 'PAM' | 'Lantana' | 'Live',
          idsToAdd: string[]
        ) => {
          const cleanName = String(siteName || '').trim();
          if (!cleanName) return;
          const key = `${projId}___${cleanName.toLowerCase()}`;
          const proj = projectMap.get(projId);
          const projName = proj?.name || projId;
          const existing = map.get(key);
          if (!existing) {
            map.set(key, {
              id: `${projId}___${cleanName}`,
              name: cleanName,
              project_id: projId,
              project_name: projName,
              source,
              stationCount: 1,
              rowIds: Array.from(new Set(idsToAdd.filter(Boolean)))
            });
          } else {
            existing.stationCount += 1;
            existing.rowIds = Array.from(new Set([...existing.rowIds, ...idsToAdd.filter(Boolean)]));
          }
        };

        // 1. Common PAM sites: only projects whose project_type is PAM (prevents Lantana/Live mirror rows from duplicating here)
        const commonMap = new Map<string, GroupedSiteOption>();
        (sitesRes.data || []).forEach((s: any) => {
          const proj = projectMap.get(s.project_id);
          if (!proj) return;
          const pType = proj.project_type || 'PAM';
          if (pType !== 'PAM') return;
          addGroupedSite(commonMap, s.project_id, s.name, 'PAM', [
            String(s.id),
            s.unique_site_id ? String(s.unique_site_id) : ''
          ]);
        });

        // 2. Live sites: only Live projects, grouped cleanly by (project_id, site_name)
        const liveMap = new Map<string, GroupedSiteOption>();
        (liveSitesRes.data || []).forEach((s: any) => {
          const proj = projectMap.get(s.project_id);
          if (!proj || proj.project_type !== 'Live') return;
          addGroupedSite(liveMap, s.project_id, s.name, 'Live', [String(s.id)]);
        });

        // 3. Lantana sites: grouped cleanly by (project_id, site_name)
        const lantanaMap = new Map<string, GroupedSiteOption>();
        (lantanaSitesRes.data || []).forEach((s: any) => {
          const proj = projectMap.get(s.project_id);
          if (!proj) return;
          addGroupedSite(lantanaMap, s.project_id, s.site_name, 'Lantana', [String(s.id)]);
        });

        const combinedSites = [
          ...Array.from(commonMap.values()),
          ...Array.from(liveMap.values()),
          ...Array.from(lantanaMap.values())
        ].sort((a, b) =>
          a.project_name.localeCompare(b.project_name) || a.name.localeCompare(b.name)
        );

        setProjects(p);
        setSites(combinedSites);

        if (projRes.error) console.error('Projects load error:', projRes.error);
        if (sitesRes.error) console.error('Sites load error:', sitesRes.error);
        if (liveSitesRes.error) console.error('Live sites load error:', liveSitesRes.error);
        if (lantanaSitesRes.error) console.error('Lantana sites load error:', lantanaSitesRes.error);
      } catch (err) {
        console.error('Failed to load project/site options:', err);
      }
    }
    loadOptions();
  }, []);

  const filteredProjects = useMemo(() => {
    if (formRole === 'Admin') return projects;
    return projects.filter(p => {
      if (formProjectType === 'Both') return true;
      if (formProjectType === 'PAM') return p.project_type === 'PAM' || p.project_type === 'Lantana';
      if (formProjectType === 'Live') return p.project_type === 'Live';
      return true;
    });
  }, [projects, formRole, formProjectType]);

  const filteredSites = useMemo(() => {
    if (formRole !== 'Site Manager') return [];
    return sites.filter(s => {
      if (formProjectType === 'Both') return true;
      if (formProjectType === 'PAM') return s.source === 'PAM' || s.source === 'Lantana';
      if (formProjectType === 'Live') return s.source === 'Live';
      return true;
    });
  }, [sites, formRole, formProjectType]);

  const isSiteChecked = (s: any) => {
    const rowIds: string[] = Array.isArray(s.rowIds) ? s.rowIds : [];
    if (rowIds.some(id => formAssignedSites.includes(id))) return true;
    // Legacy saved users who only stored site_name without rowIds
    const hasSiblingRowId = sites.some(
      other => other.id !== s.id && other.name === s.name && (other.rowIds || []).some((id: string) => formAssignedSites.includes(id))
    );
    return !hasSiblingRowId && formAssignedSites.includes(s.name);
  };

  const toggleSite = (s: any) => {
    const rowIds: string[] = Array.isArray(s.rowIds) ? s.rowIds : [];
    const checked = isSiteChecked(s);

    if (checked) {
      const toRemove = new Set([...rowIds, s.name]);
      setFormAssignedSites(prev => prev.filter(x => !toRemove.has(x)));
    } else {
      setFormAssignedSites(prev => Array.from(new Set([...prev, ...rowIds, s.name])));
    }
  };

  const renderPermissionSelectors = () => {
    if (formRole === 'Project Manager') {
      return (
        <div>
          <div className="flex items-center justify-between mb-1">
            <label className="font-extrabold text-slate-700 block">Assigned Projects</label>
            <span className="text-[10px] font-medium text-slate-400">
              Includes all current &amp; future sites in selected projects
            </span>
          </div>
          <div className="w-full max-h-44 overflow-y-auto bg-slate-50 border border-slate-200 rounded-xl p-2 space-y-1.5">
            {filteredProjects.length === 0 && <div className="text-xs text-slate-400 p-2 text-center">No projects found for this scope.</div>}
            {filteredProjects.map(p => (
              <label key={p.id} className="flex items-center gap-2 p-1.5 rounded-lg hover:bg-white cursor-pointer text-xs font-semibold text-slate-700">
                <input
                  type="checkbox"
                  value={p.id}
                  checked={formAssignedProjects.includes(p.id)}
                  onChange={(e) => {
                    const id = e.target.value;
                    setFormAssignedProjects(prev => prev.includes(id) ? prev.filter(x => x !== id) : [...prev, id]);
                  }}
                  className="w-4 h-4 rounded border-slate-300 text-indigo-600 focus:ring-indigo-500"
                />
                <span className="truncate">{p.name}</span>
                <span className="text-[10px] font-mono uppercase px-1.5 py-0.5 rounded bg-slate-200/70 text-slate-600 ml-auto shrink-0">
                  {p.project_type || 'PAM'}
                </span>
              </label>
            ))}
          </div>
        </div>
      );
    }

    if (formRole === 'Site Manager') {
      return (
        <div>
          <div className="flex items-center justify-between mb-1">
            <label className="font-extrabold text-slate-700 block">Assigned Sites</label>
            <span className="text-[10px] font-medium text-slate-400">
              Deduplicated by site across projects
            </span>
          </div>
          <div className="w-full max-h-52 overflow-y-auto bg-slate-50 border border-slate-200 rounded-xl p-2 space-y-1.5">
            {filteredSites.length === 0 && (
              <div className="text-xs text-slate-400 p-2 text-center">
                No registered sites found for this scope.
              </div>
            )}
            {filteredSites.map(s => {
              const checked = isSiteChecked(s);
              return (
                <label
                  key={s.id}
                  onClick={(e) => {
                    e.preventDefault();
                    toggleSite(s);
                  }}
                  className="flex items-center justify-between p-2 rounded-lg hover:bg-white cursor-pointer text-xs font-semibold text-slate-700 border border-transparent hover:border-slate-200 transition-all"
                >
                  <div className="flex items-center gap-2.5 min-w-0">
                    <input
                      type="checkbox"
                      checked={checked}
                      onChange={() => {}}
                      className="w-4 h-4 rounded border-slate-300 text-emerald-600 focus:ring-emerald-500 pointer-events-none shrink-0"
                    />
                    <div className="min-w-0">
                      <div className="flex items-center gap-1.5">
                        <span className="truncate font-bold text-slate-800">{s.name}</span>
                        {s.stationCount > 1 && (
                          <span className="text-[11px] font-normal text-slate-500 shrink-0">
                            ({s.stationCount} {s.source === 'Lantana' ? 'plots / recorders' : 'recorders'})
                          </span>
                        )}
                      </div>
                      <div className="text-[10px] text-slate-400 truncate">{s.project_name}</div>
                    </div>
                  </div>
                  <span className="text-[10px] font-mono uppercase px-1.5 py-0.5 rounded bg-slate-200/70 text-slate-600 shrink-0 ml-2">
                    {s.source}
                  </span>
                </label>
              );
            })}
          </div>
        </div>
      );
    }

    return null;
  };

  const showNotification = (msg: string) => {
    setSuccessMsg(msg);
    setTimeout(() => setSuccessMsg(''), 4000);
  };

  const handleEditClick = (user: User) => {
    setEditingUser(user);
    setFormName(user.name);
    setFormEmail(user.email);
    setFormRole(user.role);
    setFormOrg(user.organization || 'IISER Tirupati Bird Lab');
    setFormProjectType(user.assignedProjectType || 'Both');
    setFormAssignedProjects(user.assignedProjects || []);
    setFormAssignedSites(user.assignedSites || []);
  };

  const handleSaveUser = (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingUser) return;

    const scopedProjects = formRole === 'Project Manager' ? formAssignedProjects : [];
    const scopedSites = formRole === 'Site Manager' ? formAssignedSites : [];

    updateUserCredentials(editingUser.id, {
      name: formName,
      email: formEmail,
      role: formRole,
      organization: formOrg,
      assignedProjectType: formProjectType,
      assignedProjects: scopedProjects,
      assignedSites: scopedSites
    });

    setEditingUser(null);
    showNotification(`User account for ${formName} updated successfully!`);
  };

  const [formOtpPassword, setFormOtpPassword] = useState('TempPass_9821!');

  const handleCreateUser = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!formName || !formEmail) return;

    const otpToUse = formOtpPassword || `TempPass_${Math.floor(1000 + Math.random() * 9000)}!`;

    const scopedProjects = formRole === 'Project Manager' ? formAssignedProjects : [];
    const scopedSites = formRole === 'Site Manager' ? formAssignedSites : [];

    const newUser: User = {
      id: crypto.randomUUID(),
      name: formName,
      email: formEmail,
      password: otpToUse,
      role: formRole,
      organization: formOrg,
      assignedProjectType: formProjectType,
      assignedProjects: scopedProjects,
      assignedSites: scopedSites,
      isOneTimePassword: true,
      mustChangePassword: true,
      status: 'active',
      createdAt: new Date().toISOString().split('T')[0]
    };

    const created = await addUser(newUser);
    if (!created) return;

    const emailResult = await sendOneTimePasswordEmail({
      email: formEmail.trim(),
      name: formName.trim(),
      otpCode: otpToUse,
      isNewUser: true,
      currentUser
    });

    setIsCreateOpen(false);
    if (emailResult.dispatched) {
      showNotification(`New user account created for ${formName}! Welcome OTP email sent to ${formEmail.trim()}. (OTP: ${otpToUse})`);
    } else {
      alert(`User "${formName}" was created (OTP: ${otpToUse}), but the email could not be sent: ${emailResult.message}`);
      showNotification(`User created for ${formName} (OTP: ${otpToUse}) — email not dispatched: ${emailResult.message}`);
    }
  };

  const handleDeleteUserConfirm = (userId: string) => {
    deleteUser(userId);
    setDeleteConfirmId(null);
    showNotification(`User account deleted from directory.`);
  };

  const filteredUsers = usersList.filter(u => 
    u.name.toLowerCase().includes(searchQuery.toLowerCase()) ||
    u.email.toLowerCase().includes(searchQuery.toLowerCase()) ||
    u.organization.toLowerCase().includes(searchQuery.toLowerCase())
  );

  if (currentRole !== 'Admin') {
    return (
      <div className="space-y-6 pb-16 font-sans">
        <AdminNavTabs />
        <div className="p-10 rounded-2xl bg-white border border-[#dde1dc] text-center space-y-4 max-w-lg mx-auto shadow-xs mt-8">
          <div className="w-12 h-12 rounded-full bg-amber-50 border border-amber-200 text-amber-700 flex items-center justify-center mx-auto">
            <ShieldCheck className="w-6 h-6" />
          </div>
          <h2 className="text-xl font-bold font-serif text-[#1a1f1c]">Access Restricted</h2>
          <p className="text-xs text-[#5a635d] leading-relaxed">
            The User Auditing and Permissions Console is restricted to System Administrators only. You are currently logged in as <strong className="text-[#1f4d3a]">{currentRole}</strong>.
          </p>
          <div className="pt-2">
            <a
              href="/admin/pam"
              className="inline-flex items-center gap-1.5 px-4 py-2 bg-[#1f4d3a] text-white text-xs font-semibold rounded-xl hover:bg-[#173b2c] transition-colors"
            >
              Return to PAM Projects Console
            </a>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-5 pb-16 font-sans">
      {/* Header Banner - Compact & Clean */}
      <div className="px-5 py-4 rounded-xl bg-[#ffffff] border border-[#dde1dc] shadow-2xs">
        <div className="space-y-1">
          <div className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full bg-[#f5f6f4] border border-[#dde1dc] text-[#1f4d3a] font-mono font-bold text-[10px]">
            <Users className="w-3 h-3" />
            <span>INSTITUTIONAL GOVERNANCE</span>
          </div>
          <h1 className="text-lg md:text-xl font-serif font-bold tracking-tight text-[#1a1f1c]">
            User Auditing &amp; Permissions
          </h1>
          <p className="text-[#5a635d] text-xs max-w-3xl leading-relaxed">
            Create user accounts, audit login credentials, manage organizational affiliations, and configure project access permissions (PAM Only, Live Only, or Both).
          </p>
        </div>
      </div>

      {/* Top Controls: Console Switcher on left, Action on right */}
      <div className="flex items-center justify-between gap-3 flex-wrap">
        <AdminNavTabs compact />
        <button
          onClick={() => {
            setFormName('');
            setFormEmail('');
            setFormRole('Project Manager');
            setFormOrg('IISER Tirupati Bird Lab');
            setFormProjectType('Both');
            setFormAssignedProjects([]);
            setFormAssignedSites([]);
            setIsCreateOpen(true);
          }}
          className="px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white font-bold text-xs shadow-xs transition flex items-center gap-1.5 cursor-pointer"
        >
          <UserPlus className="w-3.5 h-3.5" />
          <span>+ Create User Account</span>
        </button>
      </div>

      {successMsg && (
        <div className="p-4 rounded-2xl bg-emerald-50 border border-emerald-200 text-emerald-800 text-xs font-bold flex items-center gap-2">
          <CheckCircle2 className="w-4 h-4 text-emerald-600 flex-shrink-0" />
          <span>{successMsg}</span>
        </div>
      )}

      {/* Directory Table Container */}
      <div className="p-6 rounded-[28px] bg-white border border-slate-200 shadow-sm space-y-5">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 border-b border-slate-100 pb-4">
          <div className="relative flex-1 max-w-md">
            <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              placeholder="Search user accounts or organizations..."
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              className="w-full bg-slate-50 border border-slate-200 rounded-xl pl-10 pr-4 py-2 text-xs font-bold text-slate-900 focus:outline-none focus:border-indigo-500"
            />
          </div>
          <span className="text-xs font-mono font-bold text-slate-500">
            Total Users: {filteredUsers.length}
          </span>
        </div>

        {/* User Table */}
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead>
              <tr className="border-b border-slate-200 text-slate-400 uppercase text-[10px] tracking-wider font-bold">
                <th className="pb-3 pl-2">User Name & Email</th>
                <th className="pb-3">Role</th>
                <th className="pb-3">Organization</th>
                <th className="pb-3">Assigned Permissions</th>
                <th className="pb-3 pr-2 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 font-medium">
              {filteredUsers.map((u) => (
                <tr key={u.id} className="hover:bg-slate-50/80 transition">
                  <td className="py-3.5 pl-2">
                    <div className="font-extrabold text-slate-900">{u.name}</div>
                    <div className="text-[11px] text-slate-400 font-mono">{u.email}</div>
                  </td>
                  <td className="py-3.5">
                    <span className={`px-2.5 py-1 rounded-xl text-[10px] font-black uppercase ${
                      u.role === 'Admin' ? 'bg-indigo-100 text-indigo-800' :
                      u.role === 'Project Manager' ? 'bg-emerald-100 text-emerald-800' :
                      'bg-slate-100 text-slate-700'
                    }`}>
                      {u.role}
                    </span>
                  </td>
                  <td className="py-3.5 font-bold text-slate-700">{u.organization || 'IISER Tirupati'}</td>
                  <td className="py-3.5">
                    <span className="px-2.5 py-1 rounded-xl text-[10px] font-black uppercase bg-slate-100 text-slate-800 border border-slate-200 inline-flex items-center gap-1">
                      {u.assignedProjectType === 'PAM' ? <Database className="w-3 h-3 text-indigo-600" /> :
                       u.assignedProjectType === 'Live' ? <Radio className="w-3 h-3 text-emerald-600" /> :
                       <Layers className="w-3 h-3 text-amber-600" />}
                      <span>{u.assignedProjectType || 'Both'} Access</span>
                    </span>
                  </td>
                  <td className="py-3.5 pr-2 text-right">
                    <div className="flex items-center justify-end gap-2">
                      <button
                        onClick={() => handleEditClick(u)}
                        className="p-2 rounded-xl bg-slate-100 text-slate-700 hover:bg-slate-200 transition"
                        title="Edit User & Permissions"
                      >
                        <Edit2 className="w-3.5 h-3.5" />
                      </button>
                      <button
                        onClick={() => setDeleteConfirmId(u.id)}
                        className="p-2 rounded-xl bg-rose-50 text-rose-700 hover:bg-rose-600 hover:text-white transition"
                        title="Delete User Account"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      {/* Edit User & Permissions Modal */}
      {editingUser && (
        <div className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="bg-white rounded-[28px] border border-slate-200 shadow-2xl max-w-lg w-full max-h-[85vh] overflow-y-auto p-6 space-y-5 animate-in fade-in zoom-in duration-150">
            <h3 className="text-lg font-black text-slate-900 border-b border-slate-100 pb-3 flex items-center gap-2">
              <Edit2 className="w-4 h-4 text-indigo-600" /> Edit User & Permissions ({editingUser.name})
            </h3>

            <form onSubmit={handleSaveUser} className="space-y-4 text-xs">
              <div>
                <label className="font-extrabold text-slate-700 block mb-1">Full Name</label>
                <input
                  type="text"
                  required
                  value={formName}
                  onChange={(e) => setFormName(e.target.value)}
                  className="w-full bg-slate-50 border border-slate-200 rounded-xl px-3.5 py-2.5 font-bold text-slate-900"
                />
              </div>

              <div>
                <label className="font-extrabold text-slate-700 block mb-1">Email Address</label>
                <input
                  type="email"
                  required
                  value={formEmail}
                  onChange={(e) => setFormEmail(e.target.value)}
                  className="w-full bg-slate-50 border border-slate-200 rounded-xl px-3.5 py-2.5 font-mono text-slate-900"
                />
              </div>

              <div>
                <label className="font-extrabold text-slate-700 block mb-1">Role</label>
                <select
                  value={formRole}
                  onChange={(e) => setFormRole(e.target.value as UserRole)}
                  className="w-full bg-slate-50 border border-slate-200 rounded-xl px-3.5 py-2.5 font-bold text-slate-900"
                >
                  <option value="Admin">Admin (Full Access to PAM & Live)</option>
                  <option value="Project Manager">Project Manager</option>
                  <option value="Site Manager">Site Manager</option>
                  <option value="Public">Public Visitor</option>
                </select>
              </div>

              <div>
                <label className="font-extrabold text-slate-700 block mb-1">Organization</label>
                <input
                  type="text"
                  value={formOrg}
                  onChange={(e) => setFormOrg(e.target.value)}
                  className="w-full bg-slate-50 border border-slate-200 rounded-xl px-3.5 py-2.5 font-bold text-slate-900"
                />
              </div>

              <div>
                <label className="font-extrabold text-slate-700 block mb-1">Assigned Project Scope Permissions</label>
                <select
                  value={formProjectType}
                  onChange={(e) => { setFormProjectType(e.target.value as any); setFormAssignedProjects([]); setFormAssignedSites([]); }}
                  className="w-full bg-slate-50 border border-slate-200 rounded-xl px-3.5 py-2.5 font-bold text-slate-900"
                >
                  <option value="Both">Both (PAM Data & Live Recorder Projects)</option>
                  <option value="PAM">PAM Only (Passive Acoustic Datasets)</option>
                  <option value="Live">Live Only (Realtime Streaming Nodes)</option>
                </select>
              </div>

              {renderPermissionSelectors()}

              <div className="pt-3 border-t border-slate-100 flex items-center justify-end gap-3">
                <button
                  type="button"
                  onClick={() => setEditingUser(null)}
                  className="px-4 py-2 rounded-xl bg-slate-100 text-slate-700 font-bold hover:bg-slate-200"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="px-5 py-2 rounded-xl bg-indigo-600 text-white font-black hover:bg-indigo-700 shadow-md shadow-indigo-600/20"
                >
                  Save Account Updates
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Create User Modal */}
      {isCreateOpen && (
        <div className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="bg-white rounded-[28px] border border-slate-200 shadow-2xl max-w-lg w-full max-h-[85vh] overflow-y-auto p-6 space-y-5 animate-in fade-in zoom-in duration-150">
            <h3 className="text-lg font-black text-slate-900 border-b border-slate-100 pb-3 flex items-center gap-2">
              <UserPlus className="w-4 h-4 text-emerald-600" /> Create New User Account
            </h3>

            <form onSubmit={handleCreateUser} className="space-y-4 text-xs">
              <div>
                <label className="font-extrabold text-slate-700 block mb-1">Full Name</label>
                <input
                  type="text"
                  required
                  value={formName}
                  onChange={(e) => setFormName(e.target.value)}
                  className="w-full bg-slate-50 border border-slate-200 rounded-xl px-3.5 py-2.5 font-bold text-slate-900"
                  placeholder="e.g. Dr. Robin Vijayan"
                />
              </div>

              <div>
                <label className="font-extrabold text-slate-700 block mb-1">Email Address</label>
                <input
                  type="email"
                  required
                  value={formEmail}
                  onChange={(e) => setFormEmail(e.target.value)}
                  className="w-full bg-slate-50 border border-slate-200 rounded-xl px-3.5 py-2.5 font-mono text-slate-900"
                  placeholder="name@organization.in"
                />
              </div>

              <div>
                <label className="font-extrabold text-slate-700 block mb-1">Role</label>
                <select
                  value={formRole}
                  onChange={(e) => setFormRole(e.target.value as UserRole)}
                  className="w-full bg-slate-50 border border-slate-200 rounded-xl px-3.5 py-2.5 font-bold text-slate-900"
                >
                  <option value="Admin">Admin (Full Access to PAM &amp; Live)</option>
                  <option value="Project Manager">Project Manager</option>
                  <option value="Site Manager">Site Manager</option>
                  <option value="Public">Public Visitor</option>
                </select>
              </div>

              <div>
                <label className="font-extrabold text-slate-700 block mb-1">Organization</label>
                <input
                  type="text"
                  value={formOrg}
                  onChange={(e) => setFormOrg(e.target.value)}
                  className="w-full bg-slate-50 border border-slate-200 rounded-xl px-3.5 py-2.5 font-bold text-slate-900"
                />
              </div>

              <div>
                <div className="flex justify-between items-center mb-1">
                  <label className="font-extrabold text-slate-700">Initial One-Time Password (OTP)</label>
                  <button
                    type="button"
                    onClick={() => setFormOtpPassword(`TempPass_${Math.floor(1000 + Math.random() * 9000)}!`)}
                    className="text-[11px] font-black text-emerald-600 hover:underline flex items-center gap-1"
                  >
                    <Sparkles className="w-3 h-3" /> Auto-Generate OTP
                  </button>
                </div>
                <input
                  type="text"
                  required
                  placeholder="Type temporary password or click Auto-Generate"
                  value={formOtpPassword}
                  onChange={(e) => setFormOtpPassword(e.target.value)}
                  className="w-full bg-slate-50 border border-slate-200 rounded-xl px-3.5 py-2.5 font-mono font-bold text-emerald-700"
                />
                <p className="text-[10px] text-slate-500 mt-1 font-medium">
                  User will be forced to change this temporary password upon initial login.
                </p>
              </div>

              <div>
                <label className="font-extrabold text-slate-700 block mb-1">Assigned Project Scope Permissions</label>
                <select
                  value={formProjectType}
                  onChange={(e) => { setFormProjectType(e.target.value as any); setFormAssignedProjects([]); setFormAssignedSites([]); }}
                  className="w-full bg-slate-50 border border-slate-200 rounded-xl px-3.5 py-2.5 font-bold text-slate-900"
                >
                  <option value="Both">Both (PAM Data &amp; Live Recorder Projects)</option>
                  <option value="PAM">PAM Only (Passive Acoustic Datasets)</option>
                  <option value="Live">Live Only (Realtime Streaming Nodes)</option>
                </select>
              </div>

              {renderPermissionSelectors()}

              <div className="pt-3 border-t border-slate-100 flex items-center justify-end gap-3">
                <button
                  type="button"
                  onClick={() => setIsCreateOpen(false)}
                  className="px-4 py-2 rounded-xl bg-slate-100 text-slate-700 font-bold hover:bg-slate-200"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="px-5 py-2 rounded-xl bg-emerald-500 text-slate-950 font-black hover:bg-emerald-400 shadow-md shadow-emerald-500/25"
                >
                  Create User
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Delete User Account Confirmation Modal */}
      {deleteConfirmId && (
        <div className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="bg-white rounded-[24px] border border-slate-200 shadow-2xl max-w-sm w-full p-6 space-y-4 text-center animate-in fade-in zoom-in duration-150">
            <Trash2 className="w-10 h-10 text-rose-600 mx-auto" />
            <h4 className="text-base font-black text-slate-900">Delete User Account?</h4>
            <p className="text-xs text-slate-500 font-medium">This action cannot be undone. User account access will be revoked immediately.</p>
            <div className="flex items-center justify-center gap-3 pt-2">
              <button
                onClick={() => setDeleteConfirmId(null)}
                className="px-4 py-2 rounded-xl bg-slate-100 text-slate-700 font-bold text-xs"
              >
                Cancel
              </button>
              <button
                onClick={() => handleDeleteUserConfirm(deleteConfirmId)}
                className="px-4 py-2 rounded-xl bg-rose-600 text-white font-black text-xs hover:bg-rose-700"
              >
                Yes, Delete User
              </button>
            </div>
          </div>
        </div>
      )}


    </div>
  );
}
