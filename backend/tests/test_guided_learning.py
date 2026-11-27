from app.models.guided_learning import GuidedCourse, GuidedLearningProgress


def test_historical_guided_learning_tables_remain_mapped() -> None:
    assert GuidedCourse.__tablename__ == "guided_courses"
    assert GuidedLearningProgress.__tablename__ == "guided_learning_progress"
