package model

type ForumOverview struct {
	UserCount     int
	PostCount     int
	CommentCount  int
	PostsLastWeek int
	Categories    []ForumCategory
	NewUsers      []ForumMember
	ActiveUsers   []ForumMember
}

type ForumCategory struct {
	ID           int
	Name         string
	PostCount    int
	CommentCount int
}

type ForumMember struct {
	ID            int
	Name          string
	AvatarURL     string
	Contributions int
}
