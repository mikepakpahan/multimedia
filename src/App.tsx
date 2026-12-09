import { useState, useEffect } from 'react';
import { invoke } from '@tauri-apps/api/core';
import { listen } from '@tauri-apps/api/event';
import { Sidebar } from './components/Sidebar';
import { MacTitlebar } from './components/MacTitlebar';
import { TaskQueue } from './components/TaskQueue';
import { DashboardTab } from './components/tabs/DashboardTab';
import { YouTubeTab } from './components/tabs/YouTubeTab';
import { VideoTab } from './components/tabs/VideoTab';
import { AudioTab } from './components/tabs/AudioTab';
import { StemMixerTab } from './components/tabs/StemMixerTab';
import { StemLibraryTab } from './components/tabs/StemLibraryTab';
import { ImageTab } from './components/tabs/ImageTab';
import { BgRemoverTab } from './components/tabs/BgRemoverTab';
import { TranscribeTab } from './components/tabs/TranscribeTab';
import { PdfTab } from './components/tabs/PdfTab';
import { SettingsTab } from './components/tabs/SettingsTab';
import { TabType, EngineStatus, MediaTask, YouTubeMetadata, ProgressPayload, TranscriptionResult, StemSeparationResult, StemProjectSummary, StemModelMode } from './types';
import './App.css';

export function App() {
  const [theme, setTheme] = useState<'light' | 'dark'>(() => {
    return (localStorage.getItem('mm_theme') as 'light' | 'dark') || 'light';
  });
  const [activeTab, setActiveTab] = useState<TabType>('dashboard');
  const [engineStatus, setEngineStatus] = useState<EngineStatus | null>(null);
  const [outputDir, setOutputDir] = useState<string>('');
  const [tasks, setTasks] = useState<MediaTask[]>([]);
  const [isQueueOpen, setIsQueueOpen] = useState<boolean>(false);
  const [transcriptionResult, setTranscriptionResult] = useState<TranscriptionResult | null>(null);
  const [isTranscribing, setIsTranscribing] = useState<boolean>(false);
  const [transcribeProgress, setTranscribeProgress] = useState<number>(0);
  const [transcribeMessage, setTranscribeMessage] = useState<string>('');
  const [transcribeError, setTranscribeError] = useState<string | null>(null);
  const [stemResult, setStemResult] = useState<StemSeparationResult | null>(null);
  const [isSeparatingStems, setIsSeparatingStems] = useState<boolean>(false);
  const [stemProgress, setStemProgress] = useState<number>(0);
  const [stemMessage, setStemMessage] = useState<string>('');
  const [stemError, setStemError] = useState<string | null>(null);
  const [savedStemProjectsCount, setSavedStemProjectsCount] = useState<number>(0);
  const [isSidebarCollapsed, setIsSidebarCollapsed] = useState<boolean>(() => {
    return localStorage.getItem('mm_sidebar_collapsed') === 'true';
  });

  const toggleSidebar = () => {
    setIsSidebarCollapsed((prev) => {
      const next = !prev;
      localStorage.setItem('mm_sidebar_collapsed', String(next));
      return next;
    });
  };

  // Sync theme with DOM and localStorage
  useEffect(() => {
    localStorage.setItem('mm_theme', theme);
    if (theme === 'dark') {
      document.documentElement.classList.add('dark');
    } else {
      document.documentElement.classList.remove('dark');
    }
  }, [theme]);

  const fetchEngines = async () => {
    try {
      const status = await invoke<EngineStatus>('check_system_engines');
      setEngineStatus(status);
      if (!outputDir) {
        setOutputDir(status.default_output_dir);
      }
    } catch (err) {
      console.error('Failed to check system engines:', err);
    }
  };

  const refreshSavedProjectsCount = async () => {
    try {
      const list = await invoke<StemProjectSummary[]>('list_stem_projects');
      setSavedStemProjectsCount(list.length);
    } catch {
      // Ignore on startup
    }
  };

  useEffect(() => {
    fetchEngines();
    refreshSavedProjectsCount();

    // Listen for real-time task progress events from Rust
    const unlistenProgressPromise = listen<ProgressPayload>('task-progress', (event) => {
      const payload = event.payload;
      if (payload.task_id.startsWith('tr-')) {
        setTranscribeProgress(Math.round(payload.progress));
        if (payload.message) setTranscribeMessage(payload.message);
        if (payload.status === 'completed') {
          setIsTranscribing(false);
          setTranscribeError(null);
        } else if (payload.status === 'failed') {
          setIsTranscribing(false);
          setTranscribeError(payload.message || 'Gagal memproses transkripsi video.');
        }
      }
      if (payload.task_id.startsWith('stem-')) {
        setStemProgress(Math.round(payload.progress));
        if (payload.message) setStemMessage(payload.message);
        if (payload.status === 'completed') {
          setIsSeparatingStems(false);
          setStemError(null);
        } else if (payload.status === 'failed') {
          setIsSeparatingStems(false);
          setStemError(payload.message || 'Gagal memisahkan instrumen audio.');
        }
      }
      setTasks((prev) =>
        prev.map((task) => {
          if (task.id === payload.task_id) {
            return {
              ...task,
              progress: Math.round(payload.progress),
              speed: payload.speed || task.speed,
              eta: payload.eta || task.eta,
              status: payload.status,
              outputPath: payload.output_path || task.outputPath,
              error: payload.status === 'failed' ? payload.message : undefined,
            };
          }
          return task;
        })
      );
    });

    const unlistenResultPromise = listen<TranscriptionResult>('transcription-result', (event) => {
      setTranscriptionResult(event.payload);
      setIsTranscribing(false);
    });

    const unlistenStemResultPromise = listen<StemSeparationResult>('stem-separation-result', (event) => {
      setStemResult(event.payload);
      setIsSeparatingStems(false);
      setStemError(null);
      refreshSavedProjectsCount();
    });

    return () => {
      unlistenProgressPromise.then((unlisten) => unlisten());
      unlistenResultPromise.then((unlisten) => unlisten());
      unlistenStemResultPromise.then((unlisten) => unlisten());
    };
  }, []);

  const handleStartDownload = async (
    url: string,
    format: string,
    metadata?: YouTubeMetadata
  ) => {
    const taskId = `yt-${Date.now()}`;
    const newTask: MediaTask = {
      id: taskId,
      name: metadata?.title || `YouTube: ${url.length > 35 ? url.substring(0, 35) + '...' : url}`,
      type: 'youtube',
      status: 'processing',
      progress: 0,
      targetFormat: format.toUpperCase(),
      thumbnail: metadata?.thumbnail,
      createdAt: Date.now(),
    };

    setTasks((prev) => [newTask, ...prev]);
    setIsQueueOpen(true);

    try {
      await invoke('start_youtube_download', {
        taskId,
        url,
        formatPreset: format,
        outputDir: outputDir || (engineStatus?.default_output_dir ?? ''),
      });
    } catch (err) {
      setTasks((prev) =>
        prev.map((t) =>
          t.id === taskId
            ? { ...t, status: 'failed', error: String(err) }
            : t
        )
      );
    }
  };

  const handleStartVideoConversion = async (
    filePath: string,
    targetFormat: string,
    preset: string
  ) => {
    const filename = filePath.split('\\').pop()?.split('/').pop() || filePath;
    const taskId = `vid-${Date.now()}-${Math.random().toString(36).substring(2, 6)}`;
    const newTask: MediaTask = {
      id: taskId,
      name: `Video: ${filename}`,
      type: 'video',
      status: 'processing',
      progress: 0,
      targetFormat: `${targetFormat.toUpperCase()} (${preset})`,
      createdAt: Date.now(),
    };

    setTasks((prev) => [newTask, ...prev]);
    setIsQueueOpen(true);

    try {
      await invoke('start_video_conversion', {
        taskId,
        inputPath: filePath,
        targetFormat,
        preset,
        outputDir: outputDir || (engineStatus?.default_output_dir ?? ''),
      });
    } catch (err) {
      setTasks((prev) =>
        prev.map((t) =>
          t.id === taskId ? { ...t, status: 'failed', error: String(err) } : t
        )
      );
    }
  };

  const handleStartAudioConversion = async (
    filePath: string,
    targetFormat: string,
    bitrate: string
  ) => {
    const filename = filePath.split('\\').pop()?.split('/').pop() || filePath;
    const taskId = `aud-${Date.now()}-${Math.random().toString(36).substring(2, 6)}`;
    const newTask: MediaTask = {
      id: taskId,
      name: `Audio: ${filename}`,
      type: 'audio',
      status: 'processing',
      progress: 0,
      targetFormat: `${targetFormat.toUpperCase()} (${bitrate}k)`,
      createdAt: Date.now(),
    };

    setTasks((prev) => [newTask, ...prev]);
    setIsQueueOpen(true);

    try {
      await invoke('start_audio_conversion', {
        taskId,
        inputPath: filePath,
        targetFormat,
        bitrate,
        outputDir: outputDir || (engineStatus?.default_output_dir ?? ''),
      });
    } catch (err) {
      setTasks((prev) =>
        prev.map((t) =>
          t.id === taskId ? { ...t, status: 'failed', error: String(err) } : t
        )
      );
    }
  };

  const handleStartImageConversion = async (
    filePath: string,
    targetFormat: string,
    quality: number,
    scalePercent: number
  ) => {
    const filename = filePath.split('\\').pop()?.split('/').pop() || filePath;
    const taskId = `img-${Date.now()}-${Math.random().toString(36).substring(2, 6)}`;
    const newTask: MediaTask = {
      id: taskId,
      name: `Image: ${filename}`,
      type: 'image',
      status: 'processing',
      progress: 0,
      targetFormat: `${targetFormat.toUpperCase()} (${quality}%)`,
      createdAt: Date.now(),
    };

    setTasks((prev) => [newTask, ...prev]);
    setIsQueueOpen(true);

    try {
      await invoke('process_image', {
        taskId,
        inputPath: filePath,
        targetFormat,
        quality,
        scalePercent: scalePercent < 100 ? scalePercent : null,
        outputDir: outputDir || (engineStatus?.default_output_dir ?? ''),
      });
    } catch (err) {
      setTasks((prev) =>
        prev.map((t) =>
          t.id === taskId ? { ...t, status: 'failed', error: String(err) } : t
        )
      );
    }
  };

  const handleStartRemoveBg = async (
    filePath: string,
    method: string,
    bgColor: string
  ) => {
    const filename = filePath.split('\\').pop()?.split('/').pop() || filePath;
    const taskId = `bg-${Date.now()}-${Math.random().toString(36).substring(2, 6)}`;
    const newTask: MediaTask = {
      id: taskId,
      name: `Hapus BG: ${filename}`,
      type: 'bgremover',
      status: 'processing',
      progress: 0,
      targetFormat: bgColor === 'transparent' ? 'PNG (Transparan)' : 'JPG (Pas Foto)',
      createdAt: Date.now(),
    };

    setTasks((prev) => [newTask, ...prev]);
    setIsQueueOpen(true);

    try {
      await invoke('start_remove_background', {
        taskId,
        inputPath: filePath,
        method,
        bgColor,
        outputDir: outputDir || (engineStatus?.default_output_dir ?? ''),
      });
    } catch (err) {
      setTasks((prev) =>
        prev.map((t) =>
          t.id === taskId ? { ...t, status: 'failed', error: String(err) } : t
        )
      );
    }
  };

  const handleStartTranscription = async (
    input: string,
    model: string,
    language: string,
    titleHint?: string
  ) => {
    const isUrl = input.startsWith('http://') || input.startsWith('https://');
    const filename = isUrl ? (titleHint || 'YouTube Video') : (input.split('\\').pop()?.split('/').pop() || input);
    const taskId = `tr-${Date.now()}-${Math.random().toString(36).substring(2, 6)}`;

    setIsTranscribing(true);
    setTranscribeProgress(5);
    setTranscribeMessage('Menyiapkan AI Speech-to-Text...');
    setTranscribeError(null);

    const newTask: MediaTask = {
      id: taskId,
      name: `Transkrip: ${filename}`,
      type: 'transcribe',
      status: 'processing',
      progress: 5,
      targetFormat: `AI (${model.toUpperCase()})`,
      createdAt: Date.now(),
    };

    setTasks((prev) => [newTask, ...prev]);
    setIsQueueOpen(true);

    try {
      await invoke('start_transcription', {
        taskId,
        input,
        model,
        language,
        outputDir: outputDir || (engineStatus?.default_output_dir ?? ''),
      });
    } catch (err) {
      setIsTranscribing(false);
      setTasks((prev) =>
        prev.map((t) =>
          t.id === taskId ? { ...t, status: 'failed', error: String(err) } : t
        )
      );
    }
  };

  const handleStartStemSeparation = async (
    filePath: string,
    model: StemModelMode
  ) => {
    const filename = filePath.split('\\').pop()?.split('/').pop() || filePath;
    const taskId = `stem-${Date.now()}-${Math.random().toString(36).substring(2, 6)}`;

    setIsSeparatingStems(true);
    setStemProgress(2);
    setStemMessage('Menyiapkan AI Pemisah Instrumen...');
    setStemError(null);

    const newTask: MediaTask = {
      id: taskId,
      name: `Stem AI: ${filename}`,
      type: 'stems',
      status: 'processing',
      progress: 2,
      targetFormat: model === 'htdemucs_6s' ? '6-STEM' : model === 'htdemucs_2s' ? '2-STEM' : '4-STEM',
      createdAt: Date.now(),
    };

    setTasks((prev) => [newTask, ...prev]);

    try {
      await invoke('start_stem_separation', {
        taskId,
        inputPath: filePath,
        model,
      });
    } catch (err) {
      setIsSeparatingStems(false);
      setStemError(String(err));
      setTasks((prev) =>
        prev.map((t) =>
          t.id === taskId ? { ...t, status: 'failed', error: String(err) } : t
        )
      );
    }
  };

  const handleOpenSavedStemProject = async (projectId: string) => {
    const loaded = await invoke<StemSeparationResult>('load_stem_project', { projectId });
    setStemResult(loaded);
    setStemError(null);
    setActiveTab('stems');
  };

  const handleStartPdfToDocx = async (filePath: string) => {
    const filename = filePath.split('\\').pop()?.split('/').pop() || filePath;
    const taskId = `pdf-${Date.now()}-${Math.random().toString(36).substring(2, 6)}`;
    const newTask: MediaTask = {
      id: taskId,
      name: `PDF -> Word: ${filename}`,
      type: 'pdf',
      status: 'processing',
      progress: 0,
      targetFormat: 'DOCX',
      createdAt: Date.now(),
    };

    setTasks((prev) => [newTask, ...prev]);
    setIsQueueOpen(true);

    try {
      await invoke('start_pdf_to_docx', {
        taskId,
        inputPath: filePath,
        outputDir: outputDir || (engineStatus?.default_output_dir ?? ''),
      });
    } catch (err) {
      setTasks((prev) =>
        prev.map((t) =>
          t.id === taskId ? { ...t, status: 'failed', error: String(err) } : t
        )
      );
    }
  };

  const handleStartPdfCompress = async (filePath: string, quality: string) => {
    const filename = filePath.split('\\').pop()?.split('/').pop() || filePath;
    const taskId = `pdf-${Date.now()}-${Math.random().toString(36).substring(2, 6)}`;
    const newTask: MediaTask = {
      id: taskId,
      name: `PDF Compress: ${filename}`,
      type: 'pdf',
      status: 'processing',
      progress: 0,
      targetFormat: `PDF (${quality.toUpperCase()})`,
      createdAt: Date.now(),
    };

    setTasks((prev) => [newTask, ...prev]);
    setIsQueueOpen(true);

    try {
      await invoke('start_pdf_compress', {
        taskId,
        inputPath: filePath,
        qualityLevel: quality,
        outputDir: outputDir || (engineStatus?.default_output_dir ?? ''),
      });
    } catch (err) {
      setTasks((prev) =>
        prev.map((t) =>
          t.id === taskId ? { ...t, status: 'failed', error: String(err) } : t
        )
      );
    }
  };

  const handleStartPdfMerge = async (filePaths: string[], outputFilename: string) => {
    const taskId = `pdf-${Date.now()}-${Math.random().toString(36).substring(2, 6)}`;
    const newTask: MediaTask = {
      id: taskId,
      name: `PDF Merge (${filePaths.length} file): ${outputFilename}`,
      type: 'pdf',
      status: 'processing',
      progress: 0,
      targetFormat: 'PDF (MERGE)',
      createdAt: Date.now(),
    };

    setTasks((prev) => [newTask, ...prev]);
    setIsQueueOpen(true);

    try {
      await invoke('start_pdf_merge', {
        taskId,
        inputPaths: filePaths,
        outputFilename,
        outputDir: outputDir || (engineStatus?.default_output_dir ?? ''),
      });
    } catch (err) {
      setTasks((prev) =>
        prev.map((t) =>
          t.id === taskId ? { ...t, status: 'failed', error: String(err) } : t
        )
      );
    }
  };

  const handleClearCompleted = () => {
    setTasks((prev) => prev.filter((t) => t.status !== 'completed' && t.status !== 'failed'));
  };

  const handleRemoveTask = (id: string) => {
    setTasks((prev) => prev.filter((t) => t.id !== id));
  };

  const activeTasksCount = tasks.filter((t) => t.status === 'processing' || t.status === 'pending').length;

  return (
    <div className="flex flex-col h-screen w-screen overflow-hidden bg-[#F6F7F9] dark:bg-[#121212] text-slate-800 dark:text-slate-100 font-sans transition-colors duration-200">
      {/* Top macOS Titlebar */}
      <MacTitlebar
        outputDir={outputDir}
        setOutputDir={setOutputDir}
        activeTasksCount={activeTasksCount}
        toggleQueueDrawer={() => setIsQueueOpen(!isQueueOpen)}
        isQueueOpen={isQueueOpen}
        theme={theme}
        setTheme={setTheme}
        isSidebarCollapsed={isSidebarCollapsed}
        toggleSidebar={toggleSidebar}
      />

      {/* Main Container: Sidebar + Content */}
      <div className="flex flex-1 min-h-0 overflow-hidden">
        {/* macOS Translucent Sidebar */}
        <Sidebar
          activeTab={activeTab}
          setActiveTab={setActiveTab}
          engineStatus={engineStatus}
          isCollapsed={isSidebarCollapsed}
          onToggleCollapse={toggleSidebar}
          savedProjectsCount={savedStemProjectsCount}
        />

        {/* Dynamic Tab Content */}
        <main className="flex-1 overflow-y-auto p-6 md:p-8">
          {activeTab === 'dashboard' && (
            <DashboardTab
              onNavigate={setActiveTab}
              onQuickProcessVideo={handleStartVideoConversion}
              onQuickProcessAudio={handleStartAudioConversion}
              onQuickProcessPdf={(file, action) => {
                if (action === 'docx') {
                  handleStartPdfToDocx(file);
                } else {
                  handleStartPdfCompress(file, 'screen');
                }
              }}
              onQuickProcessImage={(file, format, quality) =>
                handleStartImageConversion(file, format, quality, 100)
              }
              onQuickRemoveBg={(file) =>
                handleStartRemoveBg(file, 'ai', 'transparent')
              }
            />
          )}

          {activeTab === 'youtube' && (
            <YouTubeTab
              engineStatus={engineStatus}
              outputDir={outputDir}
              onStartDownload={handleStartDownload}
            />
          )}

          {activeTab === 'transcribe' && (
            <TranscribeTab
              outputDir={outputDir}
              engineStatus={engineStatus}
              onStartTranscription={handleStartTranscription}
              activeResult={transcriptionResult}
              isProcessing={isTranscribing}
              currentProgress={transcribeProgress}
              currentMessage={transcribeMessage}
              errorMessage={transcribeError}
            />
          )}

          {activeTab === 'video' && (
            <VideoTab
              outputDir={outputDir}
              engineStatus={engineStatus}
              onStartConversion={handleStartVideoConversion}
            />
          )}

          {activeTab === 'audio' && (
            <AudioTab
              outputDir={outputDir}
              engineStatus={engineStatus}
              onStartConversion={handleStartAudioConversion}
            />
          )}

          {activeTab === 'stems' && (
            <StemMixerTab
              outputDir={outputDir}
              onStartSeparation={handleStartStemSeparation}
              activeResult={stemResult}
              onClearResult={() => setStemResult(null)}
              onOpenLibrary={() => setActiveTab('stem_library')}
              savedProjectsCount={savedStemProjectsCount}
              isProcessing={isSeparatingStems}
              currentProgress={stemProgress}
              currentMessage={stemMessage}
              errorMessage={stemError}
            />
          )}

          {activeTab === 'stem_library' && (
            <StemLibraryTab
              activeProjectId={stemResult?.task_id}
              onOpenProject={handleOpenSavedStemProject}
              onCreateNew={() => {
                setStemResult(null);
                setActiveTab('stems');
              }}
              onProjectsCountChange={setSavedStemProjectsCount}
            />
          )}

          {activeTab === 'bgremover' && (
            <BgRemoverTab
              outputDir={outputDir}
              onStartRemoveBg={handleStartRemoveBg}
            />
          )}

          {activeTab === 'image' && (
            <ImageTab
              outputDir={outputDir}
              onStartConversion={handleStartImageConversion}
            />
          )}

          {activeTab === 'pdf' && (
            <PdfTab
              outputDir={outputDir}
              onStartToDocx={handleStartPdfToDocx}
              onStartCompress={handleStartPdfCompress}
              onStartMerge={handleStartPdfMerge}
            />
          )}

          {activeTab === 'settings' && (
            <SettingsTab
              engineStatus={engineStatus}
              outputDir={outputDir}
              setOutputDir={setOutputDir}
              onRefreshEngines={fetchEngines}
            />
          )}
        </main>
      </div>

      {/* Global Task Queue Panel */}
      <TaskQueue
        tasks={tasks}
        onClearCompleted={handleClearCompleted}
        onRemoveTask={handleRemoveTask}
        isOpen={isQueueOpen}
        onClose={() => setIsQueueOpen(false)}
      />
    </div>
  );
}

export default App;