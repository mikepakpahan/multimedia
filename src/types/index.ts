export type TabType = 'dashboard' | 'youtube' | 'video' | 'audio' | 'stems' | 'transcribe' | 'image' | 'bgremover' | 'pdf' | 'settings';

export interface EngineStatus {
  ffmpeg_installed: boolean;
  ffmpeg_path: string | null;
  ytdlp_installed: boolean;
  ytdlp_path: string | null;
  default_output_dir: string;
}

export interface YouTubeMetadata {
  title: string;
  thumbnail?: string;
  duration?: number;
  duration_string?: string;
  uploader?: string;
  webpage_url: string;
}

export interface ProgressPayload {
  task_id: string;
  progress: number;
  speed?: string;
  eta?: string;
  status: 'processing' | 'completed' | 'failed';
  message?: string;
  output_path?: string;
}

export interface MediaTask {
  id: string;
  name: string;
  type: 'youtube' | 'video' | 'audio' | 'stems' | 'image' | 'pdf' | 'bgremover' | 'transcribe';
  status: 'pending' | 'processing' | 'completed' | 'failed';
  progress: number; // 0 - 100
  targetFormat: string;
  outputPath?: string;
  speed?: string;
  eta?: string;
  error?: string;
  thumbnail?: string;
  createdAt: number;
}

export interface TranscriptSegment {
  start: number;
  end: number;
  text: string;
}

export interface ExportedFiles {
  txt?: string;
  srt?: string;
  vtt?: string;
  json?: string;
}

export interface TranscriptionResult {
  task_id: string;
  title: string;
  language: string;
  duration: number;
  full_text: string;
  segments: TranscriptSegment[];
  exported_files?: ExportedFiles;
}

export interface StemEngineStatus {
  ready: boolean;
  gpu_available: boolean;
  gpu_name: string | null;
  missing_packages: string[];
}

export interface StemTrackInfo {
  id: string;
  name: string;
  label: string;
  file_path: string;
  peaks: number[];
}

export interface StemSeparationResult {
  task_id: string;
  title: string;
  input_path: string;
  session_dir: string;
  model: string;
  device_used: string;
  duration: number;
  sample_rate: number;
  stems: StemTrackInfo[];
}
