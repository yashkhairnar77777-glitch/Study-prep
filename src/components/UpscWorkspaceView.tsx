import React, { useMemo, useState } from 'react';
import {
  Landmark,
  Search,
  PenTool,
  BookOpen,
  Mic2,
  Sparkles,
  CheckCircle2,
  AlertCircle,
  ArrowRight,
  Compass,
  Award,
  FileText,
} from 'lucide-react';
import { GoalConfig, SubjectCategory, UserProfile } from '../types';
import { UPSC_OPTIONAL_SUBJECTS } from '../lib/goalManager';
import { SYLLABUS_REGISTRY } from '../lib/syllabusData';
import { api } from '../lib/api';

interface UpscWorkspaceViewProps {
  profile: UserProfile;
  goalConfig: GoalConfig;
  onUpdateOptionalSubject: (optionalSubject: string) => void;
  onLaunchTutorPrompt: (prompt: string, subject?: SubjectCategory) => void;
  onSaveAsNote?: (title: string, content: string, subject: SubjectCategory) => void;
}

interface MainsPromptItem {
  id: string;
  paper: 'GS I' | 'GS II' | 'GS III' | 'GS IV' | 'Essay';
  maxMarks: number;
  wordLimit: number;
  question: string;
  modelApproach: string;
}

const MAINS_PROMPTS: MainsPromptItem[] = [
  {
    id: 'gs2-federalism',
    paper: 'GS II',
    maxMarks: 10,
    wordLimit: 150,
    question:
      'Discuss the evolving role of the Finance Commission in balancing fiscal federalism and equity across Indian states.',
    modelApproach:
      'Introduction (Article 280 & cooperative federalism) -> Horizontal vs vertical devolution criteria (15th/16th FC) -> Challenges (cess/surcharge pool, regional disparities) -> Way forward & concise conclusion.',
  },
  {
    id: 'gs3-agri-climate',
    paper: 'GS III',
    maxMarks: 15,
    wordLimit: 250,
    question:
      'Climate-resilient agriculture is essential for India’s food and nutritional security. Examine key policy instruments and technological interventions needed.',
    modelApproach:
      'Define climate vulnerability -> NICRA, drought-tolerant varieties, micro-irrigation, crop diversification -> Institutional & market gaps (MSP skew, credit/insurance) -> Balanced roadmap.',
  },
  {
    id: 'gs1-urbanization',
    paper: 'GS I',
    maxMarks: 10,
    wordLimit: 150,
    question:
      'Rapid urbanization in India poses both demographic opportunities and civic governance challenges. Analyze.',
    modelApproach:
      'Data point on urban share -> Opportunities (agglomeration economies, services, women workforce) -> Challenges (urban floods, slums, 74th Amendment devolution gaps) -> Sustainable urban planning.',
  },
  {
    id: 'gs4-ethics',
    paper: 'GS IV',
    maxMarks: 10,
    wordLimit: 150,
    question:
      'Differentiate between constitutional morality and social morality with suitable administrative examples.',
    modelApproach:
      'Define both concepts clearly -> Highlight potential conflicts (fundamental rights vs traditional norms) -> Cite administrative neutrality & Supreme Court benchmarks -> Role of civil servant.',
  },
  {
    id: 'essay-ai-ethics',
    paper: 'Essay',
    maxMarks: 125,
    wordLimit: 1000,
    question:
      'Wisdom lies not merely in mastering technology, but in aligning innovation with human dignity.',
    modelApproach:
      'Philosophical hook -> Historical arc (Industrial to AI era) -> Multi-dimensional analysis (governance, healthcare, education, inequality, ethics) -> Synthesis & visionary conclusion.',
  },
];

const INTERVIEW_BOARD_THEMES = [
  {
    id: 'daf-service',
    title: 'DAF Motivation & Service Preference',
    prompt:
      'Why do you wish to join Civil Services after your academic background, and how will you apply your training as a District Magistrate in an aspirational district?',
  },
  {
    id: 'situational-flood',
    title: 'Crisis Governance Simulation',
    prompt:
      'Flash floods have cut off two rural blocks while conflicting rumors spread on social media. Outline your first 6 hours of administrative action.',
  },
  {
    id: 'ethics-pressure',
    title: 'Administrative Integrity Dilemma',
    prompt:
      'An influential local representative requests expedited clearance for a project lacking environmental compliance. How do you handle this without stalling legitimate public welfare?',
  },
];

export const UpscWorkspaceView: React.FC<UpscWorkspaceViewProps> = ({
  profile,
  goalConfig,
  onUpdateOptionalSubject,
  onLaunchTutorPrompt,
  onSaveAsNote,
}) => {
  const [activeTab, setActiveTab] = useState<'pyq' | 'mains' | 'optional' | 'interview'>('pyq');

  // PYQ Explorer state
  const [paperFilter, setPaperFilter] = useState<string>('all');
  const [pyqSearch, setPyqSearch] = useState('');

  // Mains Answer Writing state
  const [selectedPromptId, setSelectedPromptId] = useState<string>(MAINS_PROMPTS[0].id);
  const [customQuestion, setCustomQuestion] = useState('');
  const [answerText, setAnswerText] = useState('');
  const [wordMode, setWordMode] = useState<'150' | '250' | '1000'>('150');
  const [evaluating, setEvaluating] = useState(false);
  const [evalError, setEvalError] = useState<string | null>(null);
  const [evaluationResult, setEvaluationResult] = useState<{
    awardedMarks: number;
    maxMarks: number;
    feedback: string;
    keyPointsHit: string[];
    missingPoints: string[];
    improvementTip: string;
  } | null>(null);

  // Interview prep state
  const [selectedInterviewId, setSelectedInterviewId] = useState(INTERVIEW_BOARD_THEMES[0].id);
  const [interviewDraft, setInterviewDraft] = useState('');
  const [interviewFeedback, setInterviewFeedback] = useState<string | null>(null);
  const [interviewLoading, setInterviewLoading] = useState(false);

  const upscPapers = useMemo(() => {
    const upscBoard = SYLLABUS_REGISTRY.find(b => b.id === 'UPSC');
    return upscBoard?.classes?.[0]?.subjects || [];
  }, []);

  const filteredPyqThemes = useMemo(() => {
    const q = pyqSearch.trim().toLowerCase();
    return upscPapers
      .filter(p => paperFilter === 'all' || p.id === paperFilter)
      .flatMap(paper =>
        paper.chapters.map(ch => ({
          paperId: paper.id,
          paperName: paper.name,
          chapter: ch,
        }))
      )
      .filter(item => {
        if (!q) return true;
        return (
          item.chapter.name.toLowerCase().includes(q) ||
          item.paperName.toLowerCase().includes(q) ||
          item.chapter.syllabusTopics.some(t => t.toLowerCase().includes(q))
        );
      });
  }, [upscPapers, paperFilter, pyqSearch]);

  const activeMainsPrompt =
    MAINS_PROMPTS.find(p => p.id === selectedPromptId) || MAINS_PROMPTS[0];
  const wordCount = answerText.trim() ? answerText.trim().split(/\s+/).length : 0;

  const handleEvaluateMains = async () => {
    const qText = customQuestion.trim() || activeMainsPrompt.question;
    if (!answerText.trim() || answerText.trim().length < 25) {
      setEvalError('Write at least a brief structured answer before requesting evaluation.');
      return;
    }

    setEvaluating(true);
    setEvalError(null);
    setEvaluationResult(null);

    try {
      const maxMarks = wordMode === '150' ? 10 : wordMode === '250' ? 15 : 125;
      const res = await api.evaluateSubjectiveAnswer({
        question: `[UPSC ${activeMainsPrompt.paper} | ${wordMode}-word limit] ${qText}`,
        studentAnswer: answerText.trim(),
        modelSolution: activeMainsPrompt.modelApproach,
        maxMarks,
        grade: profile.grade,
        productId: 'upsc',
      });
      setEvaluationResult(res);
    } catch (err: unknown) {
      setEvalError(err instanceof Error ? err.message : 'Mains evaluation failed.');
    } finally {
      setEvaluating(false);
    }
  };

  const handleEvaluateInterview = async () => {
    const theme =
      INTERVIEW_BOARD_THEMES.find(t => t.id === selectedInterviewId) ||
      INTERVIEW_BOARD_THEMES[0];
    if (!interviewDraft.trim()) return;
    setInterviewLoading(true);
    setInterviewFeedback(null);

    try {
      const res = await api.sendChatMessage({
        messages: [
          {
            role: 'user',
            content: `Act as a senior UPSC Personality Test (Interview) Board Member. Assess my response on balance, constitutional grounding, administrative practicality, humility, and clarity.\n\nBoard Question (${theme.title}): "${theme.prompt}"\n\nCandidate Optional: ${goalConfig.upscOptionalSubject || 'Not specified'}\nCandidate Response:\n${interviewDraft.trim()}`,
          },
        ],
        grade: profile.grade,
        competitiveExamCategory: 'Civil Services (UPSC / State PSC)',
        subject: 'UPSC General Studies',
        language: goalConfig.medium || 'English',
        explanationDepth: 'exam_ready',
        productId: 'upsc',
      });
      setInterviewFeedback(res.content);
    } catch (err: unknown) {
      setInterviewFeedback(
        err instanceof Error ? `Evaluation error: ${err.message}` : 'Unable to evaluate response.'
      );
    } finally {
      setInterviewLoading(false);
    }
  };

  return (
    <div className="h-full overflow-y-auto p-4 sm:p-6 md:p-8">
      <div className="max-w-6xl mx-auto space-y-6 pb-20">
        {/* Header */}
        <div className="surface-card rounded-2xl p-5 sm:p-6 flex flex-col md:flex-row md:items-center justify-between gap-4">
          <div className="space-y-1">
            <div className="inline-flex items-center gap-1.5 text-xs font-bold text-violet-600 dark:text-violet-400">
              <Landmark className="w-4 h-4" />
              <span>ORYQEN Civil Services Studio · {goalConfig.targetExamYear || 'Target Cycle'}</span>
            </div>
            <h1 className="font-display text-2xl sm:text-3xl font-extrabold text-slate-900 dark:text-white tracking-tight">
              UPSC Prep Studio
            </h1>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              PYQ theme explorer, structured Mains &amp; Essay evaluation, optional management, and Personality Test prep.
            </p>
          </div>

          <div className="flex flex-wrap gap-1.5 p-1 rounded-xl bg-slate-100 dark:bg-[#090e1a] border border-slate-200 dark:border-[#1e2a47]">
            {[
              { id: 'pyq', label: 'PYQ Explorer', icon: Search },
              { id: 'mains', label: 'Mains & Essay', icon: PenTool },
              { id: 'optional', label: 'Optional Subject', icon: BookOpen },
              { id: 'interview', label: 'Interview / DAF', icon: Mic2 },
            ].map(tab => {
              const Icon = tab.icon;
              const isActive = activeTab === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setActiveTab(tab.id as any)}
                  className={`px-3 py-2 rounded-lg text-xs font-bold flex items-center gap-1.5 transition-colors cursor-pointer ${
                    isActive
                      ? 'bg-white dark:bg-violet-600 text-slate-900 dark:text-white shadow-xs'
                      : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                  }`}
                >
                  <Icon className="w-3.5 h-3.5" />
                  <span>{tab.label}</span>
                </button>
              );
            })}
          </div>
        </div>

        {/* TAB 1: PYQ THEME EXPLORER */}
        {activeTab === 'pyq' && (
          <div className="space-y-4">
            <div className="surface-card rounded-2xl p-4 flex flex-col sm:flex-row gap-3 justify-between">
              <div className="relative flex-1 max-w-md">
                <Search className="w-4 h-4 absolute left-3 top-2.5 text-slate-400" />
                <input
                  type="text"
                  value={pyqSearch}
                  onChange={e => setPyqSearch(e.target.value)}
                  placeholder="Search UPSC GS themes, Polity, Economy, CSAT..."
                  className="w-full pl-9 pr-3 py-2 rounded-xl border border-slate-200 dark:border-[#1e2a47] bg-slate-50 dark:bg-[#090e1a] text-xs outline-none focus:ring-2 focus:ring-violet-500/30"
                />
              </div>
              <select
                value={paperFilter}
                onChange={e => setPaperFilter(e.target.value)}
                className="px-3 py-2 rounded-xl border border-slate-200 dark:border-[#1e2a47] bg-slate-50 dark:bg-[#090e1a] text-xs font-semibold outline-none"
              >
                <option value="all">All Papers ({upscPapers.length})</option>
                {upscPapers.map(p => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                  </option>
                ))}
              </select>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              {filteredPyqThemes.map(({ paperName, chapter }) => (
                <div
                  key={chapter.id}
                  className="surface-card rounded-2xl p-5 flex flex-col justify-between gap-4"
                >
                  <div className="space-y-2">
                    <div className="text-[11px] font-bold text-violet-600 dark:text-violet-400">
                      {paperName} · {chapter.textbookRef}
                    </div>
                    <h3 className="text-sm font-bold text-slate-900 dark:text-white">
                      {chapter.name}
                    </h3>
                    <div className="flex flex-wrap gap-1.5 pt-1">
                      {chapter.syllabusTopics.slice(0, 5).map((topic, idx) => (
                        <span
                          key={idx}
                          className="text-[11px] px-2 py-0.5 rounded-md bg-slate-100 dark:bg-[#090e1a] border border-slate-200/80 dark:border-[#1e2a47] text-slate-700 dark:text-slate-300"
                        >
                          {topic}
                        </span>
                      ))}
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-2 pt-3 border-t border-slate-200/70 dark:border-[#1e2a47]">
                    <button
                      type="button"
                      onClick={() =>
                        onLaunchTutorPrompt(
                          `Analyze recurring UPSC Prelims & Mains PYQ trends for "${chapter.name}" (${paperName}). List high-frequency sub-topics, common traps, and give 3 realistic PYQ-style practice questions with explanations.`,
                          'UPSC General Studies'
                        )
                      }
                      className="px-3 py-1.5 rounded-lg bg-violet-600 hover:bg-violet-700 text-white text-xs font-bold flex items-center gap-1.5 cursor-pointer"
                    >
                      <Sparkles className="w-3.5 h-3.5" />
                      <span>Explore PYQ Trends</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setCustomQuestion(
                          `Critically examine the contemporary relevance of ${chapter.name} (${paperName}) in Indian governance and policy.`
                        );
                        setActiveTab('mains');
                      }}
                      className="px-3 py-1.5 rounded-lg border border-slate-200 dark:border-[#1e2a47] hover:bg-slate-50 dark:hover:bg-white/5 text-xs font-semibold cursor-pointer"
                    >
                      Practice Mains Answer
                    </button>
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}

        {/* TAB 2: MAINS ANSWER WRITING & ESSAY STUDIO */}
        {activeTab === 'mains' && (
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
            <div className="lg:col-span-5 space-y-4">
              <div className="surface-card rounded-2xl p-5 space-y-3">
                <h2 className="text-sm font-bold text-slate-900 dark:text-white">
                  Select Practice Question
                </h2>
                <div className="space-y-2">
                  {MAINS_PROMPTS.map(item => (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => {
                        setSelectedPromptId(item.id);
                        setCustomQuestion('');
                        setWordMode(item.wordLimit >= 1000 ? '1000' : item.wordLimit >= 250 ? '250' : '150');
                        setEvaluationResult(null);
                      }}
                      className={`w-full text-left p-3.5 rounded-xl border transition-colors cursor-pointer space-y-1 ${
                        selectedPromptId === item.id && !customQuestion.trim()
                          ? 'border-violet-600 bg-violet-50/70 dark:bg-violet-950/30'
                          : 'border-slate-200 dark:border-[#1e2a47] bg-slate-50/60 dark:bg-[#090e1a] hover:border-violet-500/40'
                      }`}
                    >
                      <div className="flex items-center justify-between text-[11px] font-bold">
                        <span className="text-violet-600 dark:text-violet-400">{item.paper}</span>
                        <span className="text-slate-500 tabular-nums">
                          {item.wordLimit}w · {item.maxMarks} Marks
                        </span>
                      </div>
                      <p className="text-xs font-medium text-slate-800 dark:text-slate-200 line-clamp-2">
                        {item.question}
                      </p>
                    </button>
                  ))}
                </div>
              </div>

              <div className="surface-card rounded-2xl p-5 space-y-2">
                <div className="text-xs font-bold text-slate-700 dark:text-slate-300 flex items-center gap-1.5">
                  <Compass className="w-3.5 h-3.5 text-violet-500" />
                  <span>Examiner Structure Guide</span>
                </div>
                <p className="text-xs text-slate-600 dark:text-slate-400 leading-relaxed">
                  {activeMainsPrompt.modelApproach}
                </p>
              </div>
            </div>

            <div className="lg:col-span-7 space-y-4">
              <div className="surface-card rounded-2xl p-5 space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-xs font-bold text-violet-600 dark:text-violet-400">
                    Answer Sheet Workspace
                  </span>
                  <div className="flex items-center gap-1.5">
                    {(['150', '250', '1000'] as const).map(w => (
                      <button
                        key={w}
                        type="button"
                        onClick={() => setWordMode(w)}
                        className={`px-2.5 py-1 rounded-lg text-[11px] font-bold cursor-pointer ${
                          wordMode === w
                            ? 'bg-violet-600 text-white'
                            : 'bg-slate-100 dark:bg-[#090e1a] text-slate-600 dark:text-slate-400'
                        }`}
                      >
                        {w === '1000' ? 'Essay (1000w)' : `${w}w`}
                      </button>
                    ))}
                  </div>
                </div>

                <div>
                  <label className="block text-[11px] font-semibold text-slate-500 dark:text-slate-400 mb-1">
                    Question Prompt (edit to use your own UPSC / Essay prompt)
                  </label>
                  <input
                    type="text"
                    value={customQuestion || activeMainsPrompt.question}
                    onChange={e => setCustomQuestion(e.target.value)}
                    className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-[#1e2a47] bg-slate-50 dark:bg-[#090e1a] text-xs font-semibold text-slate-900 dark:text-white outline-none focus:ring-2 focus:ring-violet-500/30"
                  />
                </div>

                <div>
                  <div className="flex items-center justify-between text-[11px] text-slate-500 mb-1">
                    <span>Write Introduction, Body Subheadings &amp; Conclusion</span>
                    <span className="font-mono font-bold tabular-nums">
                      {wordCount} / {wordMode} words
                    </span>
                  </div>
                  <textarea
                    rows={10}
                    value={answerText}
                    onChange={e => setAnswerText(e.target.value)}
                    placeholder="Start writing your Mains answer here..."
                    className="w-full p-3.5 rounded-xl border border-slate-200 dark:border-[#1e2a47] bg-white dark:bg-[#090e1a] text-xs leading-relaxed text-slate-900 dark:text-slate-100 outline-none focus:ring-2 focus:ring-violet-500/30"
                  />
                </div>

                {evalError && (
                  <div className="p-3 rounded-xl bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-800 text-xs text-rose-700 dark:text-rose-300 flex items-center gap-2">
                    <AlertCircle className="w-4 h-4 shrink-0" />
                    <span>{evalError}</span>
                  </div>
                )}

                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    disabled={evaluating}
                    onClick={handleEvaluateMains}
                    className="px-4 py-2.5 rounded-xl bg-violet-600 hover:bg-violet-700 disabled:opacity-50 text-white text-xs font-bold flex items-center gap-2 cursor-pointer"
                  >
                    <Award className="w-4 h-4" />
                    <span>{evaluating ? 'Evaluating Answer...' : 'Evaluate with Examiner Rubric'}</span>
                  </button>

                  {onSaveAsNote && answerText.trim().length > 20 && (
                    <button
                      type="button"
                      onClick={() =>
                        onSaveAsNote(
                          `UPSC ${activeMainsPrompt.paper}: ${(customQuestion || activeMainsPrompt.question).slice(0, 48)}`,
                          `Question:\n${customQuestion || activeMainsPrompt.question}\n\nAnswer Draft:\n${answerText}\n${
                            evaluationResult
                              ? `\nExaminer Score: ${evaluationResult.awardedMarks}/${evaluationResult.maxMarks}\nFeedback: ${evaluationResult.feedback}`
                              : ''
                          }`,
                          'UPSC General Studies'
                        )
                      }
                      className="px-3.5 py-2.5 rounded-xl border border-slate-200 dark:border-[#1e2a47] text-xs font-semibold flex items-center gap-1.5 hover:bg-slate-50 dark:hover:bg-white/5 cursor-pointer"
                    >
                      <FileText className="w-3.5 h-3.5" />
                      <span>Save Draft to Notes</span>
                    </button>
                  )}
                </div>

                {evaluationResult && (
                  <div className="p-4 rounded-xl bg-emerald-50/70 dark:bg-emerald-950/25 border border-emerald-200 dark:border-emerald-800/60 space-y-3 text-xs">
                    <div className="flex items-center justify-between">
                      <span className="font-bold text-emerald-900 dark:text-emerald-200 flex items-center gap-1.5">
                        <CheckCircle2 className="w-4 h-4 text-emerald-600" />
                        Examiner Assessment
                      </span>
                      <span className="font-extrabold text-base text-emerald-700 dark:text-emerald-300 tabular-nums">
                        {evaluationResult.awardedMarks} / {evaluationResult.maxMarks}
                      </span>
                    </div>
                    <p className="text-slate-700 dark:text-slate-200 leading-relaxed">
                      {evaluationResult.feedback}
                    </p>
                    {evaluationResult.keyPointsHit?.length > 0 && (
                      <div>
                        <div className="font-bold text-emerald-800 dark:text-emerald-300 mb-1">
                          Strengths:
                        </div>
                        <ul className="list-disc pl-4 space-y-0.5 text-slate-700 dark:text-slate-300">
                          {evaluationResult.keyPointsHit.map((k, idx) => (
                            <li key={idx}>{k}</li>
                          ))}
                        </ul>
                      </div>
                    )}
                    {evaluationResult.missingPoints?.length > 0 && (
                      <div>
                        <div className="font-bold text-amber-800 dark:text-amber-300 mb-1">
                          Missing Dimensions / Value Addition:
                        </div>
                        <ul className="list-disc pl-4 space-y-0.5 text-slate-700 dark:text-slate-300">
                          {evaluationResult.missingPoints.map((m, idx) => (
                            <li key={idx}>{m}</li>
                          ))}
                        </ul>
                      </div>
                    )}
                    <div className="pt-2 border-t border-emerald-200/70 dark:border-emerald-800/50 font-semibold text-slate-800 dark:text-slate-200">
                      Next Step: {evaluationResult.improvementTip}
                    </div>
                  </div>
                )}
              </div>
            </div>
          </div>
        )}

        {/* TAB 3: OPTIONAL SUBJECT MANAGER */}
        {activeTab === 'optional' && (
          <div className="surface-card rounded-2xl p-6 space-y-5">
            <div className="space-y-1">
              <h2 className="text-base font-bold text-slate-900 dark:text-white">
                UPSC Optional Subject Workspace
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Active Optional:{' '}
                <strong className="text-violet-600 dark:text-violet-400">
                  {goalConfig.upscOptionalSubject || 'Not selected yet'}
                </strong>
              </p>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
              {UPSC_OPTIONAL_SUBJECTS.map(opt => {
                const isSelected = goalConfig.upscOptionalSubject === opt;
                return (
                  <button
                    key={opt}
                    type="button"
                    onClick={() => onUpdateOptionalSubject(opt)}
                    className={`p-3.5 rounded-xl border text-left transition-all cursor-pointer flex items-center justify-between gap-2 ${
                      isSelected
                        ? 'border-violet-600 bg-violet-50/70 dark:bg-violet-950/30 ring-1 ring-violet-500/30'
                        : 'border-slate-200 dark:border-[#1e2a47] bg-slate-50/50 dark:bg-[#090e1a] hover:border-violet-500/40'
                    }`}
                  >
                    <span className="text-xs font-bold text-slate-900 dark:text-white">{opt}</span>
                    {isSelected && <CheckCircle2 className="w-4 h-4 text-violet-600 shrink-0" />}
                  </button>
                );
              })}
            </div>

            <div className="flex flex-wrap gap-3 pt-2 border-t border-slate-200/80 dark:border-[#1e2a47]">
              <button
                type="button"
                onClick={() =>
                  onLaunchTutorPrompt(
                    `Create a focused Paper I & Paper II study plan, standard booklist, and 5 high-yield Mains questions for UPSC Optional: ${
                      goalConfig.upscOptionalSubject || 'Political Science & International Relations (PSIR)'
                    }.`,
                    'UPSC General Studies'
                  )
                }
                className="px-4 py-2.5 rounded-xl bg-violet-600 hover:bg-violet-700 text-white text-xs font-bold flex items-center gap-2 cursor-pointer"
              >
                <span>Generate Optional Booklist &amp; Strategy</span>
                <ArrowRight className="w-4 h-4" />
              </button>
            </div>
          </div>
        )}

        {/* TAB 4: INTERVIEW & DAF PREP */}
        {activeTab === 'interview' && (
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
            <div className="lg:col-span-5 space-y-3">
              {INTERVIEW_BOARD_THEMES.map(theme => (
                <button
                  key={theme.id}
                  type="button"
                  onClick={() => {
                    setSelectedInterviewId(theme.id);
                    setInterviewFeedback(null);
                  }}
                  className={`w-full text-left p-4 rounded-2xl border transition-colors cursor-pointer space-y-1.5 ${
                    selectedInterviewId === theme.id
                      ? 'border-violet-600 bg-violet-50/70 dark:bg-violet-950/30'
                      : 'surface-card hover:border-violet-500/40'
                  }`}
                >
                  <div className="text-xs font-bold text-violet-600 dark:text-violet-400">
                    {theme.title}
                  </div>
                  <p className="text-xs text-slate-700 dark:text-slate-300 leading-relaxed">
                    {theme.prompt}
                  </p>
                </button>
              ))}
            </div>

            <div className="lg:col-span-7 surface-card rounded-2xl p-5 space-y-4">
              <div className="text-xs font-bold text-slate-900 dark:text-white flex items-center gap-2">
                <Mic2 className="w-4 h-4 text-violet-600 dark:text-violet-400" />
                <span>Board Room Response Practice</span>
              </div>
              <textarea
                rows={7}
                value={interviewDraft}
                onChange={e => setInterviewDraft(e.target.value)}
                placeholder="Draft how you would respond calmly and objectively to the UPSC Board..."
                className="w-full p-3.5 rounded-xl border border-slate-200 dark:border-[#1e2a47] bg-white dark:bg-[#090e1a] text-xs leading-relaxed outline-none focus:ring-2 focus:ring-violet-500/30"
              />
              <button
                type="button"
                disabled={interviewLoading || !interviewDraft.trim()}
                onClick={handleEvaluateInterview}
                className="px-4 py-2.5 rounded-xl bg-violet-600 hover:bg-violet-700 disabled:opacity-50 text-white text-xs font-bold flex items-center gap-2 cursor-pointer"
              >
                <Sparkles className="w-4 h-4" />
                <span>{interviewLoading ? 'Board Assessing...' : 'Get Board Critique'}</span>
              </button>

              {interviewFeedback && (
                <div className="p-4 rounded-xl bg-slate-50 dark:bg-[#090e1a] border border-slate-200 dark:border-[#1e2a47] text-xs text-slate-700 dark:text-slate-200 whitespace-pre-wrap leading-relaxed">
                  {interviewFeedback}
                </div>
              )}
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
