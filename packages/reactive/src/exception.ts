


/**
 * Reactive内で投げられる専用のエラー
 */
class ReactiveError extends Error {

    constructor(message: string) {
        super(message);
        this.name = "ReactiveError";
    }
}

/**
 * Signalの更新中に下位の計算処理で例外が発生した際に投げられる\
 * 複数のエラーオブジェクトを保持した専用のエラー
 */
class ReactiveAggregateError extends ReactiveError {

    readonly errors: readonly unknown[];

    constructor(errors: unknown[], message: string) {
        super(message);
        this.errors = errors;
        this.name = "ReactiveAggregateError";
    }
}



export { ReactiveError, ReactiveAggregateError }