// SPDX-License-Identifier: MIT
// Copyright 2026 Alex Syrnikov <alex19srv@gmail.com>

package posts

import (
	"context"
	"errors"

	"github.com/comuniway/comuniway/backend/internal/apperror"
	"github.com/comuniway/comuniway/backend/internal/saga"
	"github.com/comuniway/comuniway/backend/internal/service/model"
)

type PostsRepo interface {
	Get(ctx context.Context, postId, viewerID int) (model.PostRepoInfo, error)
	SetReaction(ctx context.Context, postID, userID int, reaction model.PostReaction, active bool) (model.PostStats, error)
	TagCounts(ctx context.Context, category string, viewerID int, favorites bool) ([]model.PostTagCount, error)
	MyPostStats(ctx context.Context, userID int) (model.MyPostStats, error)
	List(ctx context.Context, params model.PostListParams) (model.PostListResponse, error)
	Overview(ctx context.Context) (model.ForumOverview, error)
}
type CommentsRepo interface {
	Create(ctx context.Context, comment model.CommentCreate) (model.Comment, error)
	List(ctx context.Context, postId int) ([]model.Comment, error)
}
type UserRepo interface {
	Get(ctx context.Context, userId int) (model.UserRepo, error)
}

type PostsService struct {
	saga         *saga.PostsSaga
	postsRepo    PostsRepo
	commentsRepo CommentsRepo
	userRepo     UserRepo
}

func NewPostsService(
	saga *saga.PostsSaga,
	postsRepo PostsRepo,
	commentsRepo CommentsRepo,
	userRepo UserRepo,
) *PostsService {
	return &PostsService{
		saga:         saga,
		postsRepo:    postsRepo,
		commentsRepo: commentsRepo,
		userRepo:     userRepo,
	}
}

func (s *PostsService) AddComment(ctx context.Context, comment model.CommentCreate) (model.CommentInfo, error) {
	createdComment, err := s.commentsRepo.Create(ctx, comment)
	if err != nil {
		return model.CommentInfo{}, err
	}
	userInfo, err := s.userRepo.Get(ctx, createdComment.UserID)
	if err != nil {
		return model.CommentInfo{}, err
	}
	commentInfo := model.CommentInfo{
		ID:       createdComment.ID,
		ParentID: createdComment.ParentID,
		PostID:   createdComment.PostID,
		Author: model.MessageAuthor{
			ID:          createdComment.UserID,
			Username:    userInfo.Name,
			DisplayName: userInfo.DisplayName,
			AvatarUrl:   userInfo.AvatarURL,
			Rank:        userInfo.Rank,
		},
		Content:   createdComment.Content,
		CreatedAt: createdComment.CreatedAt,
		UpdatedAt: createdComment.UpdatedAt,
	}
	return commentInfo, nil
}
func (s *PostsService) Create(ctx context.Context, post model.PostCreateService) (model.PostInfo, error) {
	// Fetch the author before inserting, so a failed read cannot leave a
	// published post behind while the editor offers to retry.
	userInfo, err := s.userRepo.Get(ctx, post.UserID)
	if errors.Is(err, apperror.NotFoundError) {
		return model.PostInfo{}, apperror.NewAuthenticationError("posts.Create", err, "unknown author")
	}
	if err != nil {
		return model.PostInfo{}, err
	}

	createdPost, err := s.saga.PostCreate(ctx, post)
	if err != nil {
		return model.PostInfo{}, err
	}
	postInfo := model.PostInfo{
		ID:       createdPost.ID,
		UUID:     createdPost.UUID,
		Category: createdPost.Category,
		Type:     createdPost.Type,
		Title:    createdPost.Title,
		Content:  createdPost.Content,
		Files:    createdPost.Files,
		Author: model.MessageAuthor{
			ID:          userInfo.ID,
			Username:    userInfo.Name,
			DisplayName: userInfo.DisplayName,
			AvatarUrl:   userInfo.AvatarURL,
			Rank:        userInfo.Rank,
		},
		Tags:      createdPost.Tags,
		PostStats: createdPost.PostStats,
		SeoMeta:   createdPost.SeoMeta,
		CreatedAt: createdPost.CreatedAt,
		UpdatedAt: createdPost.UpdatedAt,
	}
	return postInfo, nil
}

func (s *PostsService) GetPostWithComments(ctx context.Context, postId, viewerID int) (model.PostWithComments, error) {
	postInfo, err := s.postsRepo.Get(ctx, postId, viewerID)
	if err != nil {
		return model.PostWithComments{}, err
	}
	comments, err := s.commentsRepo.List(ctx, postId)
	if err != nil {
		return model.PostWithComments{}, err
	}
	var commentListItems []model.CommentListItem
	for _, comment := range comments {
		userInfo, err := s.userRepo.Get(ctx, comment.UserID)
		if err != nil {
			return model.PostWithComments{}, err
		}
		commentListItems = append(commentListItems, model.CommentListItem{
			ID:       comment.ID,
			ParentID: comment.ParentID,
			Author: model.MessageAuthor{
				ID:          userInfo.ID,
				Username:    userInfo.Name,
				DisplayName: userInfo.DisplayName,
				AvatarUrl:   userInfo.AvatarURL,
				Rank:        userInfo.Rank,
			},
			Content:   comment.Content,
			CreatedAt: comment.CreatedAt,
			UpdatedAt: comment.UpdatedAt,
		})
	}
	userInfo, err := s.userRepo.Get(ctx, postInfo.UserID)
	if err != nil {
		return model.PostWithComments{}, err
	}
	postWithComments := model.PostWithComments{
		ID:       postInfo.ID,
		UUID:     postInfo.UUID,
		Category: postInfo.Category,
		Type:     postInfo.Type,
		Author: model.MessageAuthor{
			ID:          userInfo.ID,
			Username:    userInfo.Name,
			DisplayName: userInfo.DisplayName,
			AvatarUrl:   userInfo.AvatarURL,
			Rank:        userInfo.Rank,
		},
		Title:     postInfo.Title,
		Content:   postInfo.Content,
		Files:     postInfo.Files,
		Tags:      postInfo.Tags,
		PostStats: postInfo.PostStats,
		SeoMeta:   postInfo.SeoMeta,
		CreatedAt: postInfo.CreatedAt,
		UpdatedAt: postInfo.UpdatedAt,
		Comments:  commentListItems,
	}
	return postWithComments, nil
}
func (s *PostsService) List(ctx context.Context, params model.PostListParams) (model.PostListResponse, error) {
	return s.postsRepo.List(ctx, params)
}

func (s *PostsService) Overview(ctx context.Context) (model.ForumOverview, error) {
	return s.postsRepo.Overview(ctx)
}

func (s *PostsService) SetReaction(ctx context.Context, postID, userID int, reaction model.PostReaction, active bool) (model.PostStats, error) {
	return s.postsRepo.SetReaction(ctx, postID, userID, reaction, active)
}

func (s *PostsService) TagCounts(ctx context.Context, category string, viewerID int, favorites bool) ([]model.PostTagCount, error) {
	return s.postsRepo.TagCounts(ctx, category, viewerID, favorites)
}

func (s *PostsService) MyPostStats(ctx context.Context, userID int) (model.MyPostStats, error) {
	return s.postsRepo.MyPostStats(ctx, userID)
}
