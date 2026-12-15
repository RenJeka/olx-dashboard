import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { qk } from './keys';
import { api } from './base';
import type { Project, Search } from '../types';

export function useProjects() {
  return useQuery({
    queryKey: qk.projects(),
    queryFn: () => api<Project[]>('/api/projects'),
  });
}

export function useCreateProject() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (name: string) =>
      api<Project>('/api/projects', {
        method: 'POST',
        json: { name },
      }),
    onSuccess: () => qc.invalidateQueries({ queryKey: qk.projects() }),
  });
}

export function useUpdateProject() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ projectId, name }: { projectId: number; name: string }) =>
      api<Project>(`/api/projects/${projectId}`, {
        method: 'PATCH',
        json: { name },
      }),
    onSuccess: () => qc.invalidateQueries({ queryKey: qk.projects() }),
  });
}

export function useDeleteProject() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (projectId: number) =>
      api<{ deleted: boolean }>(`/api/projects/${projectId}`, { method: 'DELETE' }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: qk.projects() });
      // Видалення проєкту відв'язує пошуки → список пошуків теж міг змінитись.
      qc.invalidateQueries({ queryKey: qk.searches() });
    },
  });
}

export function useReorderProjects() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ projectId, direction }: { projectId: number; direction: 'up' | 'down' }) =>
      api<Project>(`/api/projects/${projectId}/move`, {
        method: 'POST',
        json: { direction },
      }),
    onSuccess: () => qc.invalidateQueries({ queryKey: qk.projects() }),
  });
}

/** Призначення пошуку до проєкту (або відв'язування при projectId=null). */
export function useAssignSearchToProject() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ searchId, projectId }: { searchId: number; projectId: number | null }) =>
      api<Search>(`/api/searches/${searchId}`, {
        method: 'PATCH',
        json: { project_id: projectId },
      }),
    onSuccess: () => qc.invalidateQueries({ queryKey: qk.searches() }),
  });
}
