"""Import all models so SQLAlchemy relationship strings resolve correctly."""
from app.models.daily import DailyContent
from app.models.phrase import Phrase
from app.models.word import Word
from app.models.user import User, UserProgress, UserAchievement, UserNotificationLog, UserPushToken
from app.models.account_deletion import AccountDeletionRecord
from app.models.email_otp import EmailOtp
from app.models.quiz import QuizRecord
from app.models.learn_session import LearnSession, LearnSessionDraft
from app.models.learning_funnel import LearningFunnelEvent
from app.models.review_log import ReviewLog
from app.models.distractor_cache import DistractorCache
from app.models.dict_word import DictWord
from app.models.favorite import Favorite, FavoriteSentence
from app.models.app_setting import AppSetting
from app.models.ai_provider import AIProvider
from app.models.ai_call_log import AICallLog
from app.models.content_revision import ContentRevision, ContentRevisionAudit, GenerationJob
from app.models.quota import UserQuota, QuotaTransaction, ConversationSession, RedeemCode
from app.models.conversation_experience import (
    UserConversationPreference,
    ConversationTranslation,
    ConversationRecap,
)
from app.models.checkin import LearningCheckIn
from app.models.feedback import UserFeedback, UserFeedbackMessage
from app.models.user_exception import UserExceptionLog
from app.models.memory import (
    MemoryState, MemoryAssessment, MemoryEvent, MemoryActivityReceipt,
    MemoryMigration, MemoryPolicy,
)

from app.models.memory_activity import MemoryActivity, MemoryActivityAnswer
from app.models.speaking import (
    SpeakingAttempt, SpeakingGenerationJob, SpeakingPrompt, SpeakingScene,
    SpeakingSession,
)
from app.models.camp import (
    CampAttempt, CampDayProgress, CampEnrollment, CampOrder,
    CampRedeemCode, CampRoleplaySession,
)
